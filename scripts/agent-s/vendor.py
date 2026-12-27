"""Reproduce the unmodified Agent S source snapshot. Run with Python 3.11+."""
import hashlib
import io
import json
from pathlib import Path, PurePosixPath
import tarfile
import urllib.request

COMMIT = "3aa272d23d2994c7bbde1acbbe0ef8e8d06b8693"
ROOT = Path(__file__).resolve().parents[2]
TARGET = ROOT / "third_party" / "agent-s"
MANIFEST = ROOT / "third_party" / "agent-s-source.json"


def main():
    url = f"https://codeload.github.com/simular-ai/agent-s/tar.gz/{COMMIT}"
    archive = urllib.request.urlopen(url, timeout=120).read()
    files = {}
    with tarfile.open(fileobj=io.BytesIO(archive), mode="r:gz") as source:
        for entry in source:
            relative = PurePosixPath(*PurePosixPath(entry.name).parts[1:])
            if not relative.parts or entry.isdir():
                continue
            if not entry.isfile() or ".." in relative.parts or relative.is_absolute():
                raise ValueError(f"Unsupported archive entry: {entry.name}")
            data = source.extractfile(entry).read()
            dest = TARGET.joinpath(*relative.parts)
            if dest.exists() and dest.read_bytes() != data:
                raise ValueError(f"Refusing to overwrite changed upstream source: {relative}")
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(data)
            files[str(relative)] = hashlib.sha256(data).hexdigest()
    MANIFEST.write_text(json.dumps({
        "repository": "https://github.com/simular-ai/agent-s",
        "commit": COMMIT,
        "archiveSha256": hashlib.sha256(archive).hexdigest(),
        "files": dict(sorted(files.items())),
    }, indent=2) + "\n", encoding="utf-8")
    print(f"Vendored {len(files)} unmodified files at {COMMIT}")


if __name__ == "__main__":
    main()
