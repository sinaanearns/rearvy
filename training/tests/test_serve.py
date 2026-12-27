"""Serving tests: auth, validation, and that a withdrawn adapter stops answering at once. A stub engine stands in
for the model, so no GPU is needed.

    python -m unittest discover -s tests
"""

import json
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path

from rearvy_train.registry import Registry
from rearvy_train.serve import BadRequest, Server, make_handler, parse_request

TOKEN = "t" * 32
KEY = "abc123/staff"


class StubEngine:
    def __init__(self):
        self.calls: list[Path | None] = []

    def generate(self, messages, adapter, max_new_tokens, temperature):
        self.calls.append(adapter)
        return "adapter reply" if adapter else "base reply"


def request(body: dict, model: str = KEY) -> dict:
    return {"model": model, "messages": [{"role": "user", "content": "hello"}], **body}


def make_registry(root: Path) -> Registry:
    registry = Registry(root)
    version, adapter = registry.new_version(KEY)
    (adapter / "adapter_model.safetensors").write_bytes(b"x")
    registry.finalize(KEY, version, base_model="b", dataset={"rows": 1}, example_hashes=["h1"], metrics={})
    registry.promote(KEY, version)
    return registry


class ParseTests(unittest.TestCase):
    def test_accepts_a_normal_request_and_clamps_limits(self):
        key, messages, tokens, temperature = parse_request(request({"max_tokens": 99999, "temperature": 9}))
        self.assertEqual((key, len(messages), tokens, temperature), (KEY, 1, 1024, 2.0))

    def test_rejects_bad_requests(self):
        bad = [
            "text",
            request({}, model="../secret"),
            request({}, model="a/../b"),
            {"model": KEY, "messages": []},
            {"model": KEY, "messages": [{"role": "tool", "content": "x"}]},
            {"model": KEY, "messages": [{"role": "assistant", "content": "x"}]},
            request({"messages": [{"role": "user", "content": "x" * 17_000}]}),
            request({"max_tokens": 0}),
            request({"max_tokens": True}),
        ]
        for body in bad:
            with self.assertRaises(BadRequest, msg=str(body)[:60]):
                parse_request(body)


class ServerTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.registry = make_registry(Path(self.tmp.name))
        self.engine = StubEngine()
        self.server = Server(self.registry, self.engine, TOKEN, "base-model")

    def tearDown(self):
        self.tmp.cleanup()

    def test_needs_a_token_to_start(self):
        with self.assertRaises(ValueError):
            Server(self.registry, self.engine, "", "m")

    def test_token_check(self):
        self.assertTrue(self.server.authorized(f"Bearer {TOKEN}"))
        self.assertFalse(self.server.authorized("Bearer wrong"))
        self.assertFalse(self.server.authorized(TOKEN))
        self.assertFalse(self.server.authorized(None))

    def test_uses_the_live_adapter_and_says_which(self):
        reply = self.server.chat(request({}))
        self.assertEqual(reply["choices"][0]["message"]["content"], "adapter reply")
        self.assertEqual(reply["rearvy"]["adapter"], f"{KEY}@v0001")

    def test_base_unknown_and_other_companies_get_the_base_model(self):
        for model in ("base", "someone-else/staff", "abc123/public"):
            reply = self.server.chat(request({}, model=model))
            self.assertEqual(reply["choices"][0]["message"]["content"], "base reply", model)
            self.assertIsNone(reply["rearvy"]["adapter"])

    def test_a_withdrawn_adapter_stops_answering_at_once(self):
        self.assertEqual(self.server.chat(request({}))["rearvy"]["adapter"], f"{KEY}@v0001")
        self.registry.apply_status(KEY, {"consent_enabled": True, "revoked_hashes": ["h1"]})
        reply = self.server.chat(request({}))
        self.assertIsNone(reply["rearvy"]["adapter"])
        self.assertEqual(reply["choices"][0]["message"]["content"], "base reply")

    def test_a_purged_adapter_falls_back_to_base(self):
        self.registry.apply_status(KEY, {"consent_enabled": False})
        self.registry.purge_tainted(KEY)
        self.assertEqual(self.server.chat(request({}))["choices"][0]["message"]["content"], "base reply")


class HttpTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        server = Server(make_registry(Path(self.tmp.name)), StubEngine(), TOKEN, "base-model")
        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), make_handler(server))
        self.port = self.httpd.server_address[1]
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()

    def tearDown(self):
        self.httpd.shutdown()
        self.httpd.server_close()
        self.tmp.cleanup()

    def post(self, data: bytes, token: str | None = TOKEN, path: str = "/v1/chat/completions"):
        headers = {"Content-Type": "application/json", **({"Authorization": f"Bearer {token}"} if token else {})}
        req = urllib.request.Request(f"http://127.0.0.1:{self.port}{path}", data=data, headers=headers, method="POST")
        try:
            with urllib.request.urlopen(req, timeout=10) as response:
                return response.status, json.loads(response.read())
        except urllib.error.HTTPError as error:
            body = json.loads(error.read())
            error.close()
            return error.code, body

    def test_end_to_end(self):
        status, body = self.post(json.dumps(request({})).encode())
        self.assertEqual(status, 200)
        self.assertEqual(body["choices"][0]["message"]["content"], "adapter reply")
        self.assertEqual(self.post(json.dumps(request({})).encode(), token=None)[0], 401)
        self.assertEqual(self.post(json.dumps(request({})).encode(), token="nope")[0], 401)
        self.assertEqual(self.post(b"{not json")[0], 400)
        self.assertEqual(self.post(json.dumps({"model": "../x", "messages": []}).encode())[0], 400)
        self.assertEqual(self.post(b"x" * (256 * 1024 + 1))[0], 413)
        self.assertEqual(self.post(b"{}", path="/other")[0], 404)

    def test_health_needs_no_token_and_reveals_nothing(self):
        with urllib.request.urlopen(f"http://127.0.0.1:{self.port}/health", timeout=10) as response:
            self.assertEqual(json.loads(response.read()), {"ok": True})


if __name__ == "__main__":
    unittest.main()
