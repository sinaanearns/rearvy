"""The adapter registry: versions on disk, which one is live, rollback, and switching off anything tainted.

Layout (all under one root, git-ignored):

    <root>/<key>/v0001/adapter/...      the trained adapter files
    <root>/<key>/v0001/manifest.json    what it was trained on (hashes only), metrics, status
    <root>/<key>/CURRENT                the live version's name; absent means "use the base model"
    <root>/<key>/log.jsonl              what happened and when (never any training text)

`key` names one company and audience (a salted hash from the exporter) or "rearvy" for the shared adapter.
Standard library only.
"""

from __future__ import annotations

import json
import re
import shutil
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterable

CANDIDATE, ACTIVE, RETIRED, TAINTED = "candidate", "active", "retired", "tainted"
VERSION = re.compile(r"^v(\d{4})$")
KEY = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._/-]{0,100}$")


class RegistryError(RuntimeError):
    pass


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


class Registry:
    def __init__(self, root: str | Path):
        self.root = Path(root)

    # ----- paths -------------------------------------------------------------------------------------------
    def _dir(self, key: str) -> Path:
        if not KEY.match(key) or ".." in key.split("/"):
            raise RegistryError(f"bad registry key {key!r}")
        return self.root / key

    def version_dir(self, key: str, version: str) -> Path:
        if not VERSION.match(version):
            raise RegistryError(f"bad version {version!r}")
        return self._dir(key) / version

    def _log(self, key: str, event: str, version: str | None = None, **detail: object) -> None:
        directory = self._dir(key)
        directory.mkdir(parents=True, exist_ok=True)
        with open(directory / "log.jsonl", "a", encoding="utf-8") as handle:
            handle.write(json.dumps({"at": _now(), "event": event, "version": version, **detail}) + "\n")

    # ----- reading -----------------------------------------------------------------------------------------
    def versions(self, key: str) -> list[str]:
        directory = self._dir(key)
        if not directory.exists():
            return []
        return sorted(child.name for child in directory.iterdir() if child.is_dir() and VERSION.match(child.name))

    def manifest(self, key: str, version: str) -> dict:
        path = self.version_dir(key, version) / "manifest.json"
        if not path.exists():
            raise RegistryError(f"{key} {version} has no manifest")
        return json.loads(path.read_text(encoding="utf-8"))

    def _write_manifest(self, key: str, version: str, manifest: dict) -> None:
        (self.version_dir(key, version) / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")

    def current(self, key: str) -> str | None:
        """The live version, or None, which means the base model is used."""
        pointer = self._dir(key) / "CURRENT"
        if not pointer.exists():
            return None
        version = pointer.read_text(encoding="utf-8").strip()
        if not version or not self.version_dir(key, version).exists():
            return None
        # A tainted adapter is never live, whatever the pointer says.
        if self.manifest(key, version).get("status") == TAINTED:
            return None
        return version

    def adapter_path(self, key: str) -> Path | None:
        """Where the live adapter's files are, for the serving side. None means: no adapter, use the base model."""
        version = self.current(key)
        return self.version_dir(key, version) / "adapter" if version else None

    # ----- writing -----------------------------------------------------------------------------------------
    def new_version(self, key: str) -> tuple[str, Path]:
        """Reserves the next version and returns where to write the adapter files (its `adapter` folder)."""
        numbers = [int(VERSION.match(v).group(1)) for v in self.versions(key)]  # type: ignore[union-attr]
        version = f"v{(max(numbers) + 1 if numbers else 1):04d}"
        adapter = self.version_dir(key, version) / "adapter"
        adapter.mkdir(parents=True, exist_ok=False)
        return version, adapter

    def finalize(self, key: str, version: str, *, base_model: str, dataset: dict, example_hashes: Iterable[str], metrics: dict, kind: str = "company") -> dict:
        manifest = {
            "version": version,
            "kind": kind,
            "created_at": _now(),
            "base_model": base_model,
            "status": CANDIDATE,
            "dataset": dataset,
            "example_hashes": sorted(set(example_hashes)),
            "metrics": metrics,
            "parent": self.current(key),
        }
        self._write_manifest(key, version, manifest)
        self._log(key, "trained", version, rows=dataset.get("rows"))
        return manifest

    def promote(self, key: str, version: str) -> None:
        manifest = self.manifest(key, version)
        if manifest["status"] == TAINTED:
            raise RegistryError(f"{key} {version} is tainted and can never be promoted")
        previous = self.current(key)
        if previous and previous != version:
            old = self.manifest(key, previous)
            old["status"] = RETIRED
            self._write_manifest(key, previous, old)
        manifest["status"] = ACTIVE
        self._write_manifest(key, version, manifest)
        (self._dir(key) / "CURRENT").write_text(version + "\n", encoding="utf-8")
        self._log(key, "promoted", version, replaced=previous)

    def reject(self, key: str, version: str, reasons: list[str]) -> None:
        """A candidate that did not pass the gate: its files are deleted, its manifest kept as a record."""
        manifest = self.manifest(key, version)
        manifest["status"] = RETIRED
        manifest["rejected"] = reasons
        self._write_manifest(key, version, manifest)
        shutil.rmtree(self.version_dir(key, version) / "adapter", ignore_errors=True)
        self._log(key, "rejected", version, reasons=reasons)

    def rollback(self, key: str) -> str | None:
        """Goes back to the newest earlier version that is still usable; None if there is none (base model)."""
        live = self.current(key)
        candidates = [v for v in self.versions(key) if v != live and self.manifest(key, v)["status"] == RETIRED and (self.version_dir(key, v) / "adapter").exists()]
        # Only versions older than the live one count as "back".
        if live:
            candidates = [v for v in candidates if v < live]
        target = candidates[-1] if candidates else None
        if live:
            current = self.manifest(key, live)
            current["status"] = RETIRED
            self._write_manifest(key, live, current)
        pointer = self._dir(key) / "CURRENT"
        if target:
            manifest = self.manifest(key, target)
            manifest["status"] = ACTIVE
            self._write_manifest(key, target, manifest)
            pointer.write_text(target + "\n", encoding="utf-8")
        elif pointer.exists():
            pointer.unlink()
        self._log(key, "rolled_back", target, from_version=live)
        return target

    # ----- withdrawal --------------------------------------------------------------------------------------
    def apply_status(self, key: str, status: dict) -> list[str]:
        """Switches off every adapter trained on something that has since been withdrawn.

        `status` is the website's status.json: {"consent_enabled": bool, "revoked_hashes": [...]}. Returns the
        versions that were tainted. If the live one is among them the pointer is cleared (the base model is used)
        and the newest untainted earlier version, if any, takes over.
        """
        revoked = set(status.get("revoked_hashes", []))
        consent = bool(status.get("consent_enabled", True))
        tainted: list[str] = []
        for version in self.versions(key):
            manifest = self.manifest(key, version)
            if manifest["status"] == TAINTED or manifest.get("kind") == "rearvy":
                continue
            hashes = set(manifest.get("example_hashes", []))
            if (not consent) or (hashes & revoked):
                manifest["status"] = TAINTED
                manifest["tainted_at"] = _now()
                manifest["tainted_because"] = "consent withdrawn" if not consent else "a training example was withdrawn"
                self._write_manifest(key, version, manifest)
                tainted.append(version)
                self._log(key, "tainted", version, because=manifest["tainted_because"])
        if tainted:
            pointer = self._dir(key) / "CURRENT"
            live = pointer.read_text(encoding="utf-8").strip() if pointer.exists() else None
            if live in tainted:
                pointer.unlink()
                usable = [v for v in self.versions(key) if self.manifest(key, v)["status"] == RETIRED and (self.version_dir(key, v) / "adapter").exists()]
                if usable:
                    fallback = usable[-1]
                    manifest = self.manifest(key, fallback)
                    manifest["status"] = ACTIVE
                    self._write_manifest(key, fallback, manifest)
                    pointer.write_text(fallback + "\n", encoding="utf-8")
                    self._log(key, "fell_back", fallback, from_version=live)
        return tainted

    def purge_tainted(self, key: str) -> list[str]:
        """Deletes the files of every tainted adapter. The manifest stays, with hashes only, as a record that it existed."""
        purged: list[str] = []
        for version in self.versions(key):
            manifest = self.manifest(key, version)
            if manifest["status"] != TAINTED:
                continue
            adapter = self.version_dir(key, version) / "adapter"
            if adapter.exists():
                shutil.rmtree(adapter)
                purged.append(version)
                self._log(key, "purged", version)
        return purged
