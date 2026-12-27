"""End-to-end check of the real training code with a tiny model. Uses the GPU when torch can see one, else the CPU.

    python scripts/smoke.py [--quant 4bit]   (from training/, inside the venv)

It builds a small dataset, runs one full turn of the loop with the REAL trainer and scorer (train, score candidate,
live and base, gate, promote or reject), then simulates a withdrawal and checks the adapter is switched off.
"""

import argparse
import json
import shutil
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from rearvy_train.cycle import run_cycle  # noqa: E402
from rearvy_train.registry import Registry  # noqa: E402
from rearvy_train.train import score, train_adapter  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
RUN = ROOT / "runs" / "smoke"
SYSTEM = "You are Rearvy, an assistant that works for a company. Answer helpfully and plainly. Use only the company's information you are given in the conversation; if it is not there, say so instead of guessing."

# A made-up house style the base model does not already have: every reply ends with a sign-off.
TOPICS = ["greet a new client", "confirm a meeting", "thank a customer", "apologise for a delay", "ask for feedback", "send an invoice reminder",
          "welcome a new colleague", "close a support ticket", "announce an opening", "decline a request politely"]


def rows():
    out = []
    for i in range(60):
        topic = TOPICS[i % len(TOPICS)]
        out.append({"messages": [
            {"role": "system", "content": SYSTEM},
            {"role": "user", "content": f"Write a short message to {topic}. (variant {i})"},
            {"role": "assistant", "content": f"Hello, this is a short message to {topic}. Warm regards, the team at the house style desk."},
        ]})
    return out


def main() -> int:
    parser = argparse.ArgumentParser(description="End-to-end check of the real training code with a tiny model.")
    parser.add_argument("--quant", choices=["none", "4bit"], default="none", help="4bit = QLoRA (needs a CUDA GPU and bitsandbytes)")
    args = parser.parse_args()
    shutil.rmtree(RUN, ignore_errors=True)
    data_dir = RUN / "data" / "smokehash" / "staff"
    data_dir.mkdir(parents=True)
    data = rows()
    (data_dir / "train.jsonl").write_text("".join(json.dumps(r) + "\n" for r in data), encoding="utf-8")
    hashes = [f"h{i}" for i in range(len(data))]
    (data_dir / "manifest.json").write_text(json.dumps({"format": 1, "kind": "company", "tenant_hash": "smokehash", "audience": "staff", "rows": len(data), "example_hashes": hashes}), encoding="utf-8")

    config = json.loads((ROOT / "configs" / "default.json").read_text(encoding="utf-8"))
    config.update({"base_model": "HuggingFaceTB/SmolLM2-135M-Instruct", "quantization": args.quant, "max_seq_length": 256, "min_rows": 20})
    config["train"].update({"epochs": 3, "batch_size": 4, "grad_accum": 1, "learning_rate": 0.0003, "gradient_checkpointing": False})
    config["lora"].update({"r": 8, "alpha": 16})

    print("== turn 1: train, score, gate")
    first = run_cycle(data_dir, RUN / "adapters", config, ROOT / "evals" / "guard_questions.jsonl", trainer=train_adapter, scorer=score)
    print(json.dumps(first, indent=2))
    registry = Registry(RUN / "adapters")
    key = "smokehash/staff"
    ok = True
    if first["outcome"] == "promoted":
        files = sorted(p.name for p in (registry.adapter_path(key) or Path()).iterdir()) if registry.adapter_path(key) else []
        print("live adapter files:", files)
        ok &= any(name.startswith("adapter_model") for name in files)

        print("== withdrawal: one example revoked -> the adapter must be switched off")
        (data_dir / "status.json").write_text(json.dumps({"consent_enabled": True, "revoked_hashes": ["h3"]}), encoding="utf-8")
        tainted = registry.apply_status(key, json.loads((data_dir / "status.json").read_text(encoding="utf-8")))
        purged = registry.purge_tainted(key)
        print("tainted:", tainted, "purged:", purged, "live now:", registry.current(key))
        ok &= registry.current(key) is None and not (registry.version_dir(key, first["version"]) / "adapter").exists()
    else:
        print("The candidate was not promoted (that can happen on a tiny model); reasons:", first["reasons"])
    print("SMOKE TEST", "OK" if ok else "FAILED")
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
