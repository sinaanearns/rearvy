"""Exercise the real pinned Agent S prediction/formatter/grounding path."""
import contextlib
import io
import json
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT / "desktop-app/agent-s"), str(ROOT / "third_party/agent-s")]
from adapter import install_boundary, parse_action, translate
from host import verify_source
from gui_agents.s3.agents.agent_s import AgentS3
from gui_agents.s3.agents.grounding import OSWorldACI
from gui_agents.s3.core.engine import LMMEngineOpenAI
from gui_agents.s3.utils import common_utils, formatters
from gui_agents.s3.agents import worker
from PIL import Image

SAFE = install_boundary()
PARAMS = {"engine_type": "openai", "model": "test", "api_key": "test"}


class AdapterTests(unittest.TestCase):
    def setUp(self):
        self.aci = OSWorldACI(env=None, platform="windows", engine_params_for_generation=PARAMS,
            engine_params_for_grounding={**PARAMS, "model": "ground", "grounding_width": 1920, "grounding_height": 1080}, width=1280, height=720)
        out = io.BytesIO()
        Image.new("RGB", (1280, 720), "white").save(out, format="PNG")
        self.obs = {"screenshot": out.getvalue()}

    def test_source_and_all_eval_references(self):
        self.assertEqual(verify_source(ROOT / "third_party/agent-s", ROOT / "third_party/agent-s-source.json"), "3aa272d23d2994c7bbde1acbbe0ef8e8d06b8693")
        for module in [common_utils, formatters, worker]:
            self.assertIs(module.create_pyautogui_code, SAFE)

    def test_rejects_generated_code_during_format_validation(self):
        attacks = ["__import__('os').system('calc')", "agent.click(__import__('os').getcwd())",
            "agent.__class__()", "agent.click('x'); agent.done()", "agent.click(**{'element_description':'x'})",
            "agent.call_code_agent('run code')", "agent.set_cell_values({})", "[agent.done() for x in [1]]"]
        for code in attacks:
            with self.subTest(code=code):
                with self.assertRaises((ValueError, SyntaxError)):
                    SAFE(self.aci, code, self.obs)
                self.assertFalse(formatters.CODE_VALID_FORMATTER(self.aci, self.obs, f"```python\n{code}\n```")[0])

    def test_grounding_translation_and_cache(self):
        with patch.object(LMMEngineOpenAI, "generate", return_value="(960, 540)") as model:
            result = json.loads(SAFE(self.aci, "agent.click('the center button')", self.obs))
            self.assertEqual(result["actions"][0]["x"], 640)
            self.assertEqual(result["actions"][0]["y"], 360)
            SAFE(self.aci, "agent.click('the center button')", self.obs)
            self.assertEqual(model.call_count, 1)

    def test_actual_prediction_and_reflection(self):
        agent = AgentS3(PARAMS, self.aci, platform="windows", max_trajectory_length=8, enable_reflection=True)
        calls = []
        def generate(engine, messages, **kwargs):
            calls.append(engine.model)
            if engine.model == "ground": return "(960, 540)"
            return "```python\nagent.click('the center button')\n```"
        with patch.object(LMMEngineOpenAI, "generate", generate), contextlib.redirect_stdout(io.StringIO()):
            for _ in range(2):
                _, actions = agent.predict("Select the center button", self.obs)
                self.assertEqual(json.loads(actions[0])["actions"][0]["x"], 640)
        self.assertGreaterEqual(len(calls), 4)
        self.assertEqual(agent.executor.turn_count, 2)
        self.assertIsNone(self.aci.env)
        self.assertNotIn("def call_code_agent", agent.executor.generator_agent.system_prompt)

    def test_typing_is_data(self):
        method, params = parse_action(self.aci, "agent.type(text=\"__import__('os').system('calc')\", enter=False)")
        actions = translate(self.aci, method, params, self.obs)["actions"]
        self.assertEqual(actions, [{"type": "type", "text": "__import__('os').system('calc')"}])

    def test_key_and_wait_bounds(self):
        for code in ["agent.wait(1000)", "agent.hotkey(['ctrl', 'invalid'])", "agent.click('x', num_clicks=True)"]:
            with self.subTest(code=code), patch.object(LMMEngineOpenAI, "generate", return_value="(960, 540)"):
                with self.assertRaises((ValueError, KeyError)):
                    SAFE(self.aci, code, self.obs)


if __name__ == "__main__":
    unittest.main()
