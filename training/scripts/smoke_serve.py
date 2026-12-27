"""End-to-end check of serving with the real engine and a tiny model, on the GPU when torch sees one.

    python scripts/smoke_serve.py   (from training/, inside the venv)

Trains one small adapter, then asks the server (real model, real peft) the same question for the adapter, for the
base model, and again after a withdrawal. The adapter must change the answer; after the withdrawal the answer must
be the base model's again and the reply must say no adapter answered.
"""

import json
import shutil
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from smoke import RUN, ROOT, SYSTEM, rows  # noqa: E402
from rearvy_train.cycle import run_cycle  # noqa: E402
from rearvy_train.registry import Registry  # noqa: E402
from rearvy_train.serve import Server, TransformersEngine  # noqa: E402
from rearvy_train.train import score, train_adapter  # noqa: E402


def main() -> int:
    shutil.rmtree(RUN, ignore_errors=True)
    data_dir = RUN / "data" / "smokehash" / "staff"
    data_dir.mkdir(parents=True)
    data = rows()
    (data_dir / "train.jsonl").write_text("".join(json.dumps(r) + "\n" for r in data), encoding="utf-8")
    (data_dir / "manifest.json").write_text(json.dumps({"format": 1, "kind": "company", "tenant_hash": "smokehash", "audience": "staff", "rows": len(data), "example_hashes": [f"h{i}" for i in range(len(data))]}), encoding="utf-8")
    config = json.loads((ROOT / "configs" / "default.json").read_text(encoding="utf-8"))
    config.update({"base_model": "HuggingFaceTB/SmolLM2-135M-Instruct", "quantization": "none", "max_seq_length": 256, "min_rows": 20})
    config["train"].update({"epochs": 3, "batch_size": 4, "grad_accum": 1, "learning_rate": 0.0003, "gradient_checkpointing": False})
    config["lora"].update({"r": 8, "alpha": 16})
    result = run_cycle(data_dir, RUN / "adapters", config, ROOT / "evals" / "guard_questions.jsonl", trainer=train_adapter, scorer=score)
    print("training:", result["outcome"])
    if result["outcome"] != "promoted":
        print("SERVE SMOKE TEST SKIPPED: the tiny adapter was not promoted:", result.get("reasons"))
        return 1

    registry = Registry(RUN / "adapters")
    key = "smokehash/staff"
    server = Server(registry, TransformersEngine(config), "x" * 32, config["base_model"])
    ask = lambda model: server.chat({"model": model, "temperature": 0, "max_tokens": 40, "messages": [{"role": "system", "content": SYSTEM}, {"role": "user", "content": "Write a short message to thank a customer. (variant 4)"}]})  # noqa: E731

    tuned, base = ask(key), ask("base")
    tuned_text, base_text = tuned["choices"][0]["message"]["content"], base["choices"][0]["message"]["content"]
    print("adapter:", repr(tuned_text), tuned["rearvy"])
    print("base   :", repr(base_text), base["rearvy"])
    ok = tuned["rearvy"]["adapter"] is not None and base["rearvy"]["adapter"] is None and tuned_text != base_text
    ok &= "house style desk" in tuned_text

    registry.apply_status(key, {"consent_enabled": True, "revoked_hashes": ["h3"]})
    registry.purge_tainted(key)
    after = ask(key)
    after_text = after["choices"][0]["message"]["content"]
    print("after withdrawal:", repr(after_text), after["rearvy"])
    ok &= after["rearvy"]["adapter"] is None and after_text == base_text
    print("SERVE SMOKE TEST", "OK" if ok else "FAILED")
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
