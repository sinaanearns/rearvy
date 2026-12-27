"""One Agent S session over bounded JSON lines. No OS input or shell execution."""
import base64
import contextlib
import hashlib
import io
import json
import logging
from pathlib import Path
import sys
import zipfile

MAX_LINE = 8 * 1024 * 1024
PROTOCOL = sys.stdout
logging.disable(logging.CRITICAL)


def send(value):
    PROTOCOL.write(json.dumps(value, allow_nan=False) + "\n")
    PROTOCOL.flush()


def verify_source(root, manifest_path):
    manifest = json.loads(Path(manifest_path).read_text(encoding="utf-8"))
    if manifest["commit"] != "3aa272d23d2994c7bbde1acbbe0ef8e8d06b8693":
        raise ValueError("Wrong Agent S revision")
    if Path(root).is_file():
        with zipfile.ZipFile(root) as source:
            for relative, expected in manifest["files"].items():
                if hashlib.sha256(source.read(relative)).hexdigest() != expected:
                    raise ValueError("Agent S source checksum mismatch")
        return manifest["commit"]
    for relative, expected in manifest["files"].items():
        file = (Path(root) / relative).resolve()
        if not file.is_relative_to(Path(root).resolve()) or hashlib.sha256(file.read_bytes()).hexdigest() != expected:
            raise ValueError("Agent S source checksum mismatch")
    return manifest["commit"]


def main():
    agent = None
    grounding = None
    while True:
        line = sys.stdin.readline(MAX_LINE + 1)
        if not line:
            break
        if len(line) > MAX_LINE:
            raise ValueError("Oversized protocol message")
        request = json.loads(line)
        ident = request["id"]
        try:
            # Upstream prints model output. Discard it instead of forwarding it
            # to Electron logs, stdout protocol, or persistent trajectory files.
            with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
                if request["op"] == "init":
                    if sys.version_info[:2] != (3, 11):
                        raise ValueError("Agent S requires the bundled Python 3.11 runtime")
                    commit = verify_source(request["source"], request["manifest"])
                    import importlib.metadata
                    runtime_manifest = json.loads((Path(sys.executable).parent.parent / "runtime-manifest.json").read_text())
                    for package, version in runtime_manifest["packages"].items():
                        if importlib.metadata.version(package) != version:
                            raise ValueError("Bundled dependency version mismatch")
                    sys.path.insert(0, request["source"])
                    from adapter import install_boundary
                    install_boundary()
                    from gui_agents.s3.agents.agent_s import AgentS3
                    from gui_agents.s3.agents.grounding import OSWorldACI
                    from gui_agents.s3.core import engine
                    from functools import partial
                    engine.OpenAI = partial(engine.OpenAI, default_headers={"x-rearvy-computer-lease": request["lease"]})
                    import pytesseract
                    pytesseract.pytesseract.tesseract_cmd = request["tesseract"]
                    pytesseract.get_tesseract_version()
                    common = {"engine_type": "openai", "base_url": request["baseUrl"],
                              "api_key": request["token"], "temperature": 0}
                    reasoning = {**common, "model": "rearvy-agent-s-reasoning"}
                    ground = {**common, "model": "rearvy-agent-s-grounding",
                              "grounding_width": 1920, "grounding_height": 1080}
                    grounding = OSWorldACI(env=None, platform="windows",
                        engine_params_for_generation=reasoning, engine_params_for_grounding=ground,
                        width=request["width"], height=request["height"])
                    agent = AgentS3(reasoning, grounding, platform="windows",
                                    max_trajectory_length=8, enable_reflection=True)
                    result = {"commit": commit, "python": "3.11", "ocr": True}
                elif request["op"] == "preflight" and agent:
                    from PIL import Image, ImageDraw
                    from gui_agents.s3.core.mllm import LMMAgent
                    fixture = Image.new("RGB", (1920, 1080), "white")
                    ImageDraw.Draw(fixture).rectangle((860, 440, 1060, 640), fill="red")
                    output = io.BytesIO()
                    fixture.save(output, format="PNG")
                    vision = LMMAgent({**common, "model": "rearvy-agent-s-reasoning"})
                    vision.add_message("What color is the square? Answer with one color word.", image_content=output.getvalue())
                    answer = vision.get_response(temperature=0)
                    if "red" not in answer.lower():
                        raise ValueError("Reasoning model failed the vision preflight")
                    coords = grounding.generate_coords("the center of the red square", {"screenshot": output.getvalue()})
                    if not (860 <= coords[0] <= 1060 and 440 <= coords[1] <= 640):
                        raise ValueError(f"Grounding model failed coordinate preflight: {coords[0]}, {coords[1]}")
                    result = {"vision": True, "grounding": True}
                elif request["op"] in ("predict", "reground") and agent:
                    from PIL import Image
                    image = base64.b64decode(request["image"], validate=True)
                    with Image.open(io.BytesIO(image)) as screen:
                        if screen.size != (grounding.width, grounding.height):
                            raise ValueError("Display dimensions changed")
                    if request["op"] == "reground":
                        from adapter import translate, ALLOWED
                        prediction = request["prediction"]
                        if prediction["method"] not in ALLOWED:
                            raise ValueError("Invalid action")
                        result = translate(grounding, prediction["method"], prediction["parameters"], {"screenshot": image})
                        send({"id": ident, "ok": True, "result": result})
                        continue
                    info, actions = agent.predict(request["task"], {"screenshot": image})
                    # Upstream falls back to wait if action parsing fails. The
                    # adapter rejects that raw code instead of executing it.
                    result = json.loads(actions[0])
                    if not isinstance(result, dict) or "actions" not in result:
                        raise ValueError("Invalid action prediction")
                else:
                    raise ValueError("Unknown protocol operation")
            send({"id": ident, "ok": True, "result": result})
        except Exception as error:
            # Error type only: provider exceptions may contain tokens or images.
            message = f"Agent S {request.get('op', 'request')} failed ({type(error).__name__})"
            if isinstance(error, ValueError) and str(error).startswith(("Grounding model failed coordinate preflight", "Reasoning model failed the vision preflight")):
                message = str(error)
            body = getattr(error, "body", None)
            detail = body.get("error") if isinstance(body, dict) else None
            if isinstance(detail, dict):
                detail = detail.get("message")
            if isinstance(detail, str) and detail.startswith(("NVIDIA vision returned HTTP", "OpenRouter grounding returned HTTP", "NVIDIA vision credentials are missing", "OpenRouter credentials are missing", "Computer-use model limit reached", "Computer session expired")):
                message = detail[:300]
            send({"id": ident, "ok": False, "error": message})


if __name__ == "__main__":
    main()
