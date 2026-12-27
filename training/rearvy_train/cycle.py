"""One turn of the learning loop for one company (or for Rearvy's shared set):

    1. apply what was withdrawn since last time (consent off, deleted examples) and delete the tainted adapters
    2. read the exported dataset, check it, split it
    3. train a candidate adapter
    4. score candidate, live adapter and base model on the same questions
    5. promote the candidate only if the gate says it is clearly better and has not forgotten the basics

Training and scoring are passed in, so the loop itself is tested without a GPU.

    python -m rearvy_train.cycle --data-dir data/<hash>/staff --registry adapters --config configs/default.json
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Callable

from . import data
from .gate import Scores, decide
from .registry import Registry

Trainer = Callable[[dict, list, list, Path], dict]
Scorer = Callable[[dict, "Path | None", list, list], Scores]


def registry_key(manifest: dict) -> str:
    if manifest.get("kind") == "rearvy":
        return "rearvy"
    if not manifest.get("tenant_hash") or not manifest.get("audience"):
        raise ValueError("a company manifest needs tenant_hash and audience")
    return f"{manifest['tenant_hash']}/{manifest['audience']}"


def run_cycle(
    data_dir: str | Path,
    registry_root: str | Path,
    config: dict,
    guard_path: str | Path,
    *,
    trainer: Trainer,
    scorer: Scorer,
) -> dict:
    data_dir = Path(data_dir)
    manifest = json.loads((data_dir / "manifest.json").read_text(encoding="utf-8"))
    key = registry_key(manifest)
    registry = Registry(registry_root)

    # 1. Withdrawals first, so nothing trained on withdrawn data stays live even if this run later fails.
    status_file = data_dir / "status.json"
    tainted: list[str] = []
    if status_file.exists():
        tainted = registry.apply_status(key, json.loads(status_file.read_text(encoding="utf-8")))
        registry.purge_tainted(key)

    # 2. The data.
    rows = data.load_rows(data_dir / "train.jsonl")
    if manifest.get("rows") is not None and manifest["rows"] != len(rows):
        raise data.DataError(f"manifest says {manifest['rows']} rows but the file has {len(rows)}; export again")
    min_rows = int(config.get("min_rows", 50))
    if len(rows) < min_rows:
        return {"outcome": "skipped", "reasons": [f"only {len(rows)} examples; need {min_rows}"], "key": key, "tainted": tainted, "version": None}
    train_rows, val_rows = data.split(rows, float(config.get("validation_fraction", 0.1)))
    guard_rows = data.load_rows(guard_path)

    # 3. Train a candidate.
    version, adapter_dir = registry.new_version(key)
    metrics = trainer(config, train_rows, val_rows, adapter_dir)

    # 4. Score everything on the same questions.
    candidate = scorer(config, adapter_dir, val_rows, guard_rows)
    base = scorer(config, None, val_rows, guard_rows)
    live_path = registry.adapter_path(key)
    current = scorer(config, live_path, val_rows, guard_rows) if live_path else None
    metrics.update({
        "val_loss": candidate.val_loss, "guard_loss": candidate.guard_loss,
        "base_val_loss": base.val_loss, "base_guard_loss": base.guard_loss,
        **({"live_val_loss": current.val_loss, "live_guard_loss": current.guard_loss} if current else {}),
    })

    # 5. Decide.
    gate = config.get("gate", {})
    decision = decide(candidate, base, current, rows=len(rows), min_rows=min_rows, margin=float(gate.get("margin", 0.02)), guard_tolerance=float(gate.get("guard_tolerance", 0.15)))
    registry.finalize(
        key, version, base_model=config["base_model"], kind=manifest.get("kind", "company"),
        dataset={"rows": len(rows), "hash": data.dataset_hash(rows), "audience": manifest.get("audience"), "val_rows": len(val_rows)},
        example_hashes=manifest.get("example_hashes", []), metrics=metrics,
    )
    if decision.promote:
        registry.promote(key, version)
        return {"outcome": "promoted", "reasons": [], "key": key, "version": version, "metrics": metrics, "tainted": tainted}
    registry.reject(key, version, decision.reasons)
    return {"outcome": "rejected", "reasons": decision.reasons, "key": key, "version": version, "metrics": metrics, "tainted": tainted}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="One turn of the Rearvy learning loop.")
    parser.add_argument("--data-dir", required=True, help="folder with train.jsonl and manifest.json (and status.json) from the website export")
    parser.add_argument("--registry", default="adapters")
    parser.add_argument("--config", default="configs/default.json")
    parser.add_argument("--guard", default="evals/guard_questions.jsonl")
    parser.add_argument("--sync-only", action="store_true", help="only apply withdrawals (switch off and delete tainted adapters), no training")
    args = parser.parse_args(argv)
    config = json.loads(Path(args.config).read_text(encoding="utf-8"))

    if args.sync_only:
        manifest = json.loads((Path(args.data_dir) / "manifest.json").read_text(encoding="utf-8"))
        key = registry_key(manifest)
        registry = Registry(args.registry)
        status_file = Path(args.data_dir) / "status.json"
        tainted = registry.apply_status(key, json.loads(status_file.read_text(encoding="utf-8"))) if status_file.exists() else []
        purged = registry.purge_tainted(key)
        print(json.dumps({"key": key, "tainted": tainted, "purged": purged, "live": registry.current(key)}))
        return 0

    from .train import score, train_adapter  # heavy imports only when training

    result = run_cycle(args.data_dir, args.registry, config, args.guard, trainer=train_adapter, scorer=score)
    print(json.dumps(result, indent=2))
    return 0 if result["outcome"] in ("promoted", "skipped") else 1


if __name__ == "__main__":
    raise SystemExit(main())
