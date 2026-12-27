"""Package every manifest entry, including files Electron Builder normally omits."""
import json
from pathlib import Path
import sys
import zipfile
ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "desktop-app/agent-s"))
from host import verify_source
source = ROOT / "third_party/agent-s"
manifest = ROOT / "third_party/agent-s-source.json"
verify_source(source, manifest)
target = ROOT / "desktop-app/.generated/agent-s-source.zip"
with zipfile.ZipFile(target, "w", compression=zipfile.ZIP_DEFLATED) as archive:
    for relative in json.loads(manifest.read_text())["files"]:
        entry = zipfile.ZipInfo(relative, date_time=(2026, 1, 1, 0, 0, 0))
        entry.compress_type = zipfile.ZIP_DEFLATED
        archive.writestr(entry, (source / relative).read_bytes())
verify_source(target, manifest)
print("Complete upstream source archive verified")
