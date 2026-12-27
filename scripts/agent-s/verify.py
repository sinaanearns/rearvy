"""Release preflight: real imports, pinned source, dependency versions, OCR."""
import argparse
import hashlib
import importlib.metadata
import json
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[2]


def verify(runtime):
    if sys.version_info[:2] != (3, 11):
        raise RuntimeError("Python 3.11 is required")
    sys.path.insert(0, str(ROOT / "desktop-app/agent-s"))
    from host import verify_source
    verify_source(ROOT / "third_party/agent-s", ROOT / "third_party/agent-s-source.json")
    for line in (ROOT / "scripts/agent-s/requirements-win.lock").read_text().splitlines():
        match = re.match(r"^([a-zA-Z0-9_.-]+)==([^\s]+)", line)
        if match and importlib.metadata.version(match[1]) != match[2]:
            raise RuntimeError(f"Dependency version mismatch: {match[1]}")
    sys.path.insert(0, str(ROOT / "third_party/agent-s"))
    from adapter import install_boundary
    install_boundary()
    from gui_agents.s3.agents.agent_s import AgentS3
    from gui_agents.s3.agents.grounding import OSWorldACI
    from PIL import Image, ImageDraw, ImageFont
    import pytesseract
    pytesseract.pytesseract.tesseract_cmd = str(runtime / "tesseract/tesseract.exe")
    pytesseract.get_tesseract_version()
    fixture = Image.new("RGB", (500, 100), "white")
    ImageDraw.Draw(fixture).text((15, 15), "REARVY TEST 123", fill="black", font=ImageFont.truetype("arial.ttf", 32))
    if "REARVY" not in pytesseract.image_to_string(fixture).upper():
        raise RuntimeError("OCR synthetic test failed")
    print("Pinned AgentS3, OSWorldACI, dependencies and synthetic OCR: passed")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--runtime", type=Path, required=True)
    verify(parser.parse_args().runtime)
