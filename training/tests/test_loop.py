"""Tests for the learning loop that need no GPU and no model: data checks, the registry, the gate and the cycle.

    python -m unittest discover -s tests
"""

import json
import tempfile
import unittest
from pathlib import Path

from rearvy_train import data
from rearvy_train.cycle import registry_key, run_cycle
from rearvy_train.evaluate import label_ids
from rearvy_train.gate import Scores, decide
from rearvy_train.registry import ACTIVE, CANDIDATE, RETIRED, TAINTED, Registry, RegistryError

GUARD = Path(__file__).resolve().parent.parent / "evals" / "guard_questions.jsonl"
CONFIG = {"base_model": "test/base", "min_rows": 5, "validation_fraction": 0.2, "gate": {"margin": 0.02, "guard_tolerance": 0.15}}


def chat(n: int) -> dict:
    return {"messages": [{"role": "system", "content": "s"}, {"role": "user", "content": f"question {n}"}, {"role": "assistant", "content": f"answer {n}"}]}


def write_dataset(directory: Path, rows: list[dict], hashes: list[str] | None = None, kind: str = "company") -> None:
    directory.mkdir(parents=True, exist_ok=True)
    (directory / "train.jsonl").write_text("".join(json.dumps(r) + "\n" for r in rows), encoding="utf-8")
    manifest = {"format": 1, "kind": kind, "tenant_hash": "abc123" if kind == "company" else None, "audience": "staff" if kind == "company" else None,
                "rows": len(rows), "example_hashes": hashes if hashes is not None else [f"h{i}" for i in range(len(rows))]}
    (directory / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")


class DataTests(unittest.TestCase):
    def test_load_checks_the_shape_and_drops_duplicates(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "t.jsonl"
            path.write_text(json.dumps(chat(1)) + "\n" + json.dumps(chat(1)) + "\n\n" + json.dumps(chat(2)) + "\n", encoding="utf-8")
            self.assertEqual(len(data.load_rows(path)), 2)
            for bad in ['{"messages": []}', "not json", json.dumps({"messages": [{"role": "user", "content": "x"}]}),
                        json.dumps({"messages": [{"role": "system", "content": "s"}, {"role": "user", "content": " "}, {"role": "assistant", "content": "a"}]})]:
                path.write_text(bad + "\n", encoding="utf-8")
                with self.assertRaises(data.DataError):
                    data.load_rows(path)

    def test_split_is_stable_when_rows_are_added(self):
        rows = [chat(i) for i in range(200)]
        train, val = data.split(rows, 0.1)
        self.assertTrue(0 < len(val) < 40)
        more_train, more_val = data.split(rows + [chat(i) for i in range(200, 260)], 0.1)
        self.assertTrue(all(row in more_val for row in val), "an old validation row never moves to training")
        self.assertTrue(all(row in more_train for row in train))
        tiny_train, tiny_val = data.split([chat(1), chat(2), chat(3)], 0.1)
        self.assertGreaterEqual(len(tiny_val), 1)

    def test_dataset_hash_ignores_order(self):
        rows = [chat(i) for i in range(5)]
        self.assertEqual(data.dataset_hash(rows), data.dataset_hash(list(reversed(rows))))
        self.assertNotEqual(data.dataset_hash(rows), data.dataset_hash(rows[:-1]))

    def test_guard_questions_are_valid(self):
        self.assertGreaterEqual(len(data.load_rows(GUARD)), 15)


class LabelTests(unittest.TestCase):
    def test_only_the_reply_is_learned(self):
        ids, labels = label_ids([1, 2, 3], [1, 2, 3, 7, 8], 16)
        self.assertEqual(ids, [1, 2, 3, 7, 8])
        self.assertEqual(labels, [-100, -100, -100, 7, 8])

    def test_too_long_or_empty_replies_are_skipped(self):
        self.assertIsNone(label_ids([1, 2], [1, 2, 3, 4, 5, 6], 4))
        self.assertIsNone(label_ids([1, 2, 3], [1, 2, 3], 16))


class GateTests(unittest.TestCase):
    base = Scores(val_loss=2.0, guard_loss=1.0)

    def test_clearly_better_and_no_forgetting_is_promoted(self):
        self.assertTrue(decide(Scores(1.5, 1.05), self.base, None, rows=100).promote)

    def test_not_better_than_the_base_model_is_refused(self):
        decision = decide(Scores(1.99, 1.0), self.base, None, rows=100)
        self.assertFalse(decision.promote)
        self.assertIn("not at least", decision.reasons[0])

    def test_must_beat_the_live_adapter_and_the_base_model(self):
        current = Scores(1.4, 1.0)
        self.assertFalse(decide(Scores(1.39, 1.0), self.base, current, rows=100).promote, "needs a real margin over the live adapter")
        self.assertTrue(decide(Scores(1.2, 1.0), self.base, current, rows=100).promote)
        worse_live = Scores(2.5, 1.0)
        self.assertFalse(decide(Scores(2.1, 1.0), self.base, worse_live, rows=100).promote, "worse than no adapter at all")

    def test_forgetting_general_ability_is_refused(self):
        decision = decide(Scores(1.0, 1.5), self.base, None, rows=100)
        self.assertFalse(decision.promote)
        self.assertTrue(any("general-question" in reason for reason in decision.reasons))

    def test_too_few_examples_is_refused(self):
        self.assertFalse(decide(Scores(1.0, 1.0), self.base, None, rows=10, min_rows=50).promote)


def make_adapter(registry: Registry, key: str, hashes: list[str], promote: bool = True) -> str:
    version, adapter = registry.new_version(key)
    (adapter / "adapter_model.bin").write_bytes(b"weights")
    registry.finalize(key, version, base_model="b", dataset={"rows": len(hashes)}, example_hashes=hashes, metrics={})
    if promote:
        registry.promote(key, version)
    return version


class RegistryTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.registry = Registry(self.tmp.name)
        self.key = "abc123/staff"

    def tearDown(self):
        self.tmp.cleanup()

    def test_versions_promote_and_rollback(self):
        self.assertIsNone(self.registry.current(self.key), "no adapter means the base model")
        v1 = make_adapter(self.registry, self.key, ["a", "b"])
        v2 = make_adapter(self.registry, self.key, ["a", "b", "c"])
        self.assertEqual((v1, v2), ("v0001", "v0002"))
        self.assertEqual(self.registry.current(self.key), v2)
        self.assertEqual(self.registry.manifest(self.key, v1)["status"], RETIRED)
        self.assertEqual(self.registry.rollback(self.key), v1)
        self.assertEqual(self.registry.current(self.key), v1)
        self.assertEqual(self.registry.manifest(self.key, v1)["status"], ACTIVE)
        self.assertIsNone(self.registry.rollback(self.key), "nothing older is left, so back to the base model")
        self.assertIsNone(self.registry.current(self.key))

    def test_a_withdrawn_example_switches_off_every_adapter_that_used_it(self):
        v1 = make_adapter(self.registry, self.key, ["a", "b"])
        v2 = make_adapter(self.registry, self.key, ["a", "c"])
        v3 = make_adapter(self.registry, self.key, ["d", "e"])
        # "c" is withdrawn: only v2 used it.
        tainted = self.registry.apply_status(self.key, {"consent_enabled": True, "revoked_hashes": ["c"]})
        self.assertEqual(tainted, [v2])
        self.assertEqual(self.registry.current(self.key), v3, "the live one did not use it and stays live")
        # Now "d" is withdrawn: the live adapter is switched off and the newest clean older one takes over.
        tainted = self.registry.apply_status(self.key, {"consent_enabled": True, "revoked_hashes": ["d"]})
        self.assertEqual(tainted, [v3])
        self.assertEqual(self.registry.current(self.key), v1)
        # Everything else withdrawn: back to the base model.
        self.registry.apply_status(self.key, {"consent_enabled": True, "revoked_hashes": ["a"]})
        self.assertIsNone(self.registry.current(self.key))
        self.assertIsNone(self.registry.adapter_path(self.key))

    def test_withdrawn_consent_taints_everything_and_files_are_deleted(self):
        v1 = make_adapter(self.registry, self.key, ["a"])
        self.assertEqual(self.registry.apply_status(self.key, {"consent_enabled": False, "revoked_hashes": []}), [v1])
        self.assertIsNone(self.registry.current(self.key))
        self.assertTrue((self.registry.version_dir(self.key, v1) / "adapter" / "adapter_model.bin").exists(), "tainted but still on disk until purged")
        self.assertEqual(self.registry.purge_tainted(self.key), [v1])
        self.assertFalse((self.registry.version_dir(self.key, v1) / "adapter").exists())
        manifest = self.registry.manifest(self.key, v1)
        self.assertEqual(manifest["status"], TAINTED)
        self.assertNotIn("question", json.dumps(manifest), "the record keeps hashes only")

    def test_a_tainted_adapter_can_never_be_promoted_or_live(self):
        v1 = make_adapter(self.registry, self.key, ["a"], promote=False)
        self.registry.apply_status(self.key, {"consent_enabled": True, "revoked_hashes": ["a"]})
        with self.assertRaises(RegistryError):
            self.registry.promote(self.key, v1)
        (Path(self.tmp.name) / self.key / "CURRENT").write_text(v1, encoding="utf-8")
        self.assertIsNone(self.registry.current(self.key), "even a stale pointer cannot make a tainted adapter live")

    def test_the_shared_rearvy_adapter_is_not_affected_by_company_withdrawals(self):
        version, adapter = self.registry.new_version("rearvy")
        (adapter / "w.bin").write_bytes(b"x")
        self.registry.finalize("rearvy", version, base_model="b", dataset={}, example_hashes=[], metrics={}, kind="rearvy")
        self.registry.promote("rearvy", version)
        self.assertEqual(self.registry.apply_status("rearvy", {"consent_enabled": False, "revoked_hashes": ["a"]}), [])
        self.assertEqual(self.registry.current("rearvy"), version)

    def test_bad_keys_are_refused(self):
        for key in ["../x", "a/../../b", "", "/abs", "a b"]:
            with self.assertRaises(RegistryError):
                self.registry.versions(key)

    def test_the_log_never_holds_training_text(self):
        make_adapter(self.registry, self.key, ["a"])
        log = (Path(self.tmp.name) / self.key / "log.jsonl").read_text(encoding="utf-8")
        self.assertIn("promoted", log)
        self.assertNotIn("answer", log)


class FakeTrainer:
    def __init__(self):
        self.calls = 0

    def __call__(self, config, train_rows, val_rows, adapter_dir):
        self.calls += 1
        (Path(adapter_dir) / "adapter_model.bin").write_bytes(b"weights")
        return {"train_loss": 0.5}


def scorer_with(candidate: Scores, base: Scores, live: Scores | None = None):
    def score(config, adapter, val_rows, guard_rows):
        if adapter is None:
            return base
        return live if (live is not None and not str(adapter).endswith("trainer")) and getattr(score, "live_path", None) == str(adapter) else candidate

    return score


class CycleTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.data = self.root / "data" / "abc123" / "staff"
        self.registry = self.root / "adapters"

    def tearDown(self):
        self.tmp.cleanup()

    def run_it(self, candidate: Scores, base: Scores = Scores(2.0, 1.0), live: Scores | None = None):
        registry = Registry(self.registry)
        live_path = registry.adapter_path("abc123/staff")

        def score(config, adapter, val_rows, guard_rows):
            if adapter is None:
                return base
            if live_path is not None and Path(adapter) == live_path:
                return live or candidate
            return candidate

        return run_cycle(self.data, self.registry, CONFIG, GUARD, trainer=FakeTrainer(), scorer=score)

    def test_a_better_adapter_is_promoted_and_becomes_live(self):
        write_dataset(self.data, [chat(i) for i in range(20)])
        result = self.run_it(Scores(1.2, 1.0))
        self.assertEqual(result["outcome"], "promoted")
        registry = Registry(self.registry)
        self.assertEqual(registry.current("abc123/staff"), result["version"])
        self.assertEqual(registry.manifest("abc123/staff", result["version"])["status"], ACTIVE)

    def test_a_worse_adapter_is_rejected_and_its_files_removed(self):
        write_dataset(self.data, [chat(i) for i in range(20)])
        first = self.run_it(Scores(1.2, 1.0))
        second = self.run_it(Scores(1.19, 1.0), live=Scores(1.2, 1.0))
        self.assertEqual(second["outcome"], "rejected")
        registry = Registry(self.registry)
        self.assertEqual(registry.current("abc123/staff"), first["version"], "the live adapter is untouched")
        self.assertFalse((registry.version_dir("abc123/staff", second["version"]) / "adapter").exists())

    def test_too_few_examples_trains_nothing(self):
        write_dataset(self.data, [chat(i) for i in range(3)])
        trainer = FakeTrainer()
        result = run_cycle(self.data, self.registry, CONFIG, GUARD, trainer=trainer, scorer=lambda *a: Scores(1, 1))
        self.assertEqual(result["outcome"], "skipped")
        self.assertEqual(trainer.calls, 0)

    def test_withdrawals_are_applied_before_anything_else(self):
        hashes = [f"h{i}" for i in range(20)]
        write_dataset(self.data, [chat(i) for i in range(20)], hashes)
        first = self.run_it(Scores(1.2, 1.0))
        self.assertEqual(Registry(self.registry).current("abc123/staff"), first["version"])
        # An example is withdrawn; the export is regenerated without it and a status file says which hash went.
        write_dataset(self.data, [chat(i) for i in range(1, 20)], hashes[1:])
        (self.data / "status.json").write_text(json.dumps({"consent_enabled": True, "revoked_hashes": ["h0"]}), encoding="utf-8")
        result = self.run_it(Scores(1.3, 1.0))
        self.assertEqual(result["tainted"], [first["version"]])
        registry = Registry(self.registry)
        self.assertFalse((registry.version_dir("abc123/staff", first["version"]) / "adapter").exists(), "the old adapter's files are gone")
        self.assertEqual(registry.current("abc123/staff"), result["version"], "the new adapter, trained without it, is live")

    def test_a_stale_export_is_refused(self):
        write_dataset(self.data, [chat(i) for i in range(20)])
        manifest = json.loads((self.data / "manifest.json").read_text(encoding="utf-8"))
        manifest["rows"] = 99
        (self.data / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
        with self.assertRaises(data.DataError):
            run_cycle(self.data, self.registry, CONFIG, GUARD, trainer=FakeTrainer(), scorer=lambda *a: Scores(1, 1))

    def test_registry_keys(self):
        self.assertEqual(registry_key({"kind": "rearvy"}), "rearvy")
        self.assertEqual(registry_key({"kind": "company", "tenant_hash": "h", "audience": "public"}), "h/public")
        with self.assertRaises(ValueError):
            registry_key({"kind": "company"})


if __name__ == "__main__":
    unittest.main()
