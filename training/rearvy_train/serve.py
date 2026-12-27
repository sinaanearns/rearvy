"""Serving adapters: an OpenAI-compatible chat endpoint for a GPU host or a client-owned machine (Phase 7).

    python -m rearvy_train.serve --registry adapters --config configs/default.json --port 8710

`model` in a request names one registry key: a company adapter ("<hash>/staff"), "rearvy" for the shared adapter,
or "base" for the plain base model. Every request reads the registry fresh from disk, so an adapter that was
tainted, rolled back or purged stops being used by the very next request, with no restart. An unknown key, an
adapter that is gone, or one that is switched off all answer with the base model (never someone else's adapter),
and the reply says which version answered.

Safety:
- Needs a bearer token (REARVY_SERVE_TOKEN). The server refuses to start without one and listens on 127.0.0.1
  unless told otherwise; put TLS in front of it (a tunnel or reverse proxy) before exposing it.
- Request size, message count, length and generated tokens are bounded. Nothing in a request is logged.
- One generation at a time (one GPU); loaded adapters are kept in a small cache and dropped when withdrawn.

Standard library only here; the model engine imports torch lazily, and tests use a stub engine.
"""

from __future__ import annotations

import argparse
import hmac
import json
import os
import threading
import time
import uuid
from collections import OrderedDict
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Protocol

from .registry import KEY, Registry, RegistryError

MAX_BODY_BYTES = 256 * 1024
MAX_MESSAGES = 40
MAX_MESSAGE_CHARS = 16_000
MAX_NEW_TOKENS = 1024
BASE_KEY = "base"


class Engine(Protocol):
    def generate(self, messages: list[dict], adapter: Path | None, max_new_tokens: int, temperature: float) -> str:
        """Answers with the base model (adapter None) or with the adapter's files at that path."""


class BadRequest(ValueError):
    pass


def parse_request(body: object) -> tuple[str, list[dict], int, float]:
    """Validates an OpenAI-style chat request and returns (key, messages, max_new_tokens, temperature)."""
    if not isinstance(body, dict):
        raise BadRequest("The request body must be a JSON object.")
    key = body.get("model")
    if not isinstance(key, str) or not (key == BASE_KEY or KEY.match(key)) or ".." in key.split("/"):
        raise BadRequest('"model" must be a registry key, or "base".')
    messages = body.get("messages")
    if not isinstance(messages, list) or not messages or len(messages) > MAX_MESSAGES:
        raise BadRequest(f"Send between 1 and {MAX_MESSAGES} messages.")
    clean: list[dict] = []
    for message in messages:
        if not isinstance(message, dict) or message.get("role") not in ("system", "user", "assistant") or not isinstance(message.get("content"), str):
            raise BadRequest("Each message needs a role (system, user or assistant) and text content.")
        content = message["content"]
        if len(content) > MAX_MESSAGE_CHARS:
            raise BadRequest(f"A message is longer than {MAX_MESSAGE_CHARS} characters.")
        clean.append({"role": message["role"], "content": content})
    if clean[-1]["role"] != "user":
        raise BadRequest("The last message must be from the user.")
    limit = body.get("max_tokens", 512)
    if isinstance(limit, bool) or not isinstance(limit, int) or limit < 1:
        raise BadRequest('"max_tokens" must be a positive whole number.')
    temperature = body.get("temperature", 0.7)
    if isinstance(temperature, bool) or not isinstance(temperature, (int, float)):
        raise BadRequest('"temperature" must be a number.')
    return key, clean, min(limit, MAX_NEW_TOKENS), min(max(float(temperature), 0.0), 2.0)


class Server:
    """The request logic, separate from HTTP so it is tested without sockets."""

    def __init__(self, registry: Registry, engine: Engine, token: str, model_name: str):
        if not token:
            raise ValueError("A serving token is required (REARVY_SERVE_TOKEN).")
        self.registry = registry
        self.engine = engine
        self.token = token
        self.model_name = model_name
        self._lock = threading.Lock()

    def authorized(self, header: str | None) -> bool:
        supplied = header[7:] if header and header.lower().startswith("bearer ") else ""
        return hmac.compare_digest(supplied.encode("utf-8"), self.token.encode("utf-8"))

    def live_adapter(self, key: str) -> tuple[Path | None, str | None]:
        """The adapter to use right now (read fresh), or (None, None) for the base model."""
        if key == BASE_KEY:
            return None, None
        try:
            version = self.registry.current(key)
            path = self.registry.adapter_path(key)
        except RegistryError:
            return None, None
        if version is None or path is None or not path.exists():
            return None, None
        return path, version

    def chat(self, body: object) -> dict:
        key, messages, max_tokens, temperature = parse_request(body)
        with self._lock:
            # Looked up inside the lock, so a withdrawal that landed while this request waited is respected.
            path, version = self.live_adapter(key)
            text = self.engine.generate(messages, path, max_tokens, temperature)
        return {
            "id": f"chatcmpl-{uuid.uuid4().hex[:24]}",
            "object": "chat.completion",
            "created": int(time.time()),
            "model": self.model_name,
            "choices": [{"index": 0, "message": {"role": "assistant", "content": text}, "finish_reason": "stop"}],
            "rearvy": {"adapter": f"{key}@{version}" if version else None},
        }


def make_handler(server: Server):
    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, format: str, *args: object) -> None:  # noqa: A002 - never log requests
            return

        def _send(self, status: int, payload: dict) -> None:
            data = json.dumps(payload).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self) -> None:  # noqa: N802
            if self.path == "/health":
                self._send(200, {"ok": True})
            else:
                self._send(404, {"error": "Not found."})

        def do_POST(self) -> None:  # noqa: N802
            if self.path != "/v1/chat/completions":
                return self._send(404, {"error": "Not found."})
            if not server.authorized(self.headers.get("Authorization")):
                return self._send(401, {"error": "A valid bearer token is required."})
            try:
                length = int(self.headers.get("Content-Length", "0"))
            except ValueError:
                length = -1
            if length <= 0 or length > MAX_BODY_BYTES:
                return self._send(413 if length > MAX_BODY_BYTES else 400, {"error": "Send a JSON body of up to 256 KB."})
            try:
                body = json.loads(self.rfile.read(length))
            except (ValueError, UnicodeDecodeError):
                return self._send(400, {"error": "The body is not valid JSON."})
            try:
                self._send(200, server.chat(body))
            except BadRequest as error:
                self._send(400, {"error": str(error)})
            except Exception:  # noqa: BLE001 - never leak internals or request text
                self._send(500, {"error": "The model could not answer."})

    return Handler


class TransformersEngine:
    """The real engine: one base model in memory, adapters attached on demand (a few kept warm)."""

    def __init__(self, config: dict, max_loaded: int = 3):
        from .train import _load_model

        self._torch = __import__("torch")
        self.config = config
        self.model, self.tokenizer = _load_model(config, for_training=False)
        self.model.eval()
        self.peft = None
        self.max_loaded = max_loaded
        self.loaded: OrderedDict[str, Path] = OrderedDict()

    def _name(self, path: Path) -> str:
        # The name includes the version folder, so a new version of the same key is a different adapter.
        return "a_" + "_".join(path.parts[-4:-1]).replace("/", "_").replace(".", "_")

    def _attach(self, path: Path) -> str:
        from peft import PeftModel

        name = self._name(path)
        if name in self.loaded:
            self.loaded.move_to_end(name)
            return name
        if self.peft is None:
            self.peft = PeftModel.from_pretrained(self.model, str(path), adapter_name=name)
        else:
            self.peft.load_adapter(str(path), adapter_name=name)
        self.loaded[name] = path
        while len(self.loaded) > self.max_loaded:
            old, _ = self.loaded.popitem(last=False)
            self.peft.delete_adapter(old)
        return name

    def _drop_missing(self) -> None:
        """An adapter whose files were purged must not stay in memory (or stay selected)."""
        if self.peft is None:
            return
        for name, path in list(self.loaded.items()):
            if not path.exists():
                self.peft.delete_adapter(name)
                del self.loaded[name]
        if not self.loaded:
            # Nothing left: take the LoRA layers out entirely and go back to the plain base model.
            self.model = self.peft.unload()
            self.peft = None
        elif self.peft.active_adapter not in self.loaded:
            self.peft.set_adapter(next(iter(self.loaded)))

    def generate(self, messages: list[dict], adapter: Path | None, max_new_tokens: int, temperature: float) -> str:
        torch = self._torch
        self._drop_missing()
        prompt = self.tokenizer.apply_chat_template(messages, tokenize=False, add_generation_prompt=True)
        encoded = self.tokenizer(prompt, return_tensors="pt", add_special_tokens=False)
        limit = int(self.config.get("max_seq_length", 1024))
        if encoded["input_ids"].shape[1] >= limit:
            raise BadRequest("The conversation is longer than this model can read.")
        device = next(self.model.parameters()).device
        encoded = {k: v.to(device) for k, v in encoded.items()}
        options = {"max_new_tokens": max_new_tokens, "pad_token_id": self.tokenizer.pad_token_id}
        options.update({"do_sample": True, "temperature": max(temperature, 0.05)} if temperature > 0 else {"do_sample": False})

        def run(model) -> str:
            with torch.no_grad():
                output = model.generate(**encoded, **options)
            return self.tokenizer.decode(output[0][encoded["input_ids"].shape[1]:], skip_special_tokens=True).strip()

        if adapter is None:
            if self.peft is None:
                return run(self.model)
            with self.peft.disable_adapter():
                return run(self.peft)
        name = self._attach(adapter)
        self.peft.set_adapter(name)
        return run(self.peft)


def main() -> None:
    parser = argparse.ArgumentParser(description="Serve the live adapters over an OpenAI-compatible endpoint.")
    parser.add_argument("--registry", default="adapters")
    parser.add_argument("--config", default="configs/default.json")
    parser.add_argument("--host", default="127.0.0.1", help="Use 0.0.0.0 only behind TLS (a tunnel or reverse proxy).")
    parser.add_argument("--port", type=int, default=8710)
    args = parser.parse_args()
    token = os.environ.get("REARVY_SERVE_TOKEN", "")
    if len(token) < 24:
        raise SystemExit("Set REARVY_SERVE_TOKEN to a long random secret (at least 24 characters) before serving.")
    config = json.loads(Path(args.config).read_text(encoding="utf-8"))
    engine = TransformersEngine(config)
    server = Server(Registry(args.registry), engine, token, config["base_model"])
    httpd = ThreadingHTTPServer((args.host, args.port), make_handler(server))
    print(f"Serving {config['base_model']} with adapters from {args.registry} on http://{args.host}:{args.port}")
    httpd.serve_forever()


if __name__ == "__main__":
    main()
