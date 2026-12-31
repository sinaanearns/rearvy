import os
import unittest
from unittest.mock import patch

from runner import choose_provider, get_nvidia_api_key


class BrowserModelRouting(unittest.TestCase):
    def test_retired_models_use_qwen_with_general_key(self):
        for model in ("moonshotai/kimi-k2.6", "deepseek-ai/deepseek-v4-flash-0731",
                      "nvidia/nemotron-3-super-120b-a12b", "qwen/qwen4-35b-a3b"):
            with self.subTest(model=model), patch.dict(os.environ, {
                "BROWSER_USE_LLM_PROVIDER": "nvidia",
                "BROWSER_USE_MODEL": model,
                "NVIDIA_API_KEY": "general",
                "NVIDIA_DEEPSEEK_API_KEY": "legacy",
            }, clear=True):
                provider, selected = choose_provider()
                self.assertEqual((provider, selected), ("nvidia", "qwen/qwen4-35b-a3b"))
                self.assertEqual(get_nvidia_api_key(selected), "general")
