"""Reading, checking and splitting the training files the website exports. Standard library only."""

from __future__ import annotations

import hashlib
import json
from pathlib import Path
from typing import Iterable

MAX_MESSAGE_CHARS = 8000
ROLES = ("system", "user", "assistant")


class DataError(ValueError):
    """The training file is not something we should train on."""


def _check_row(row: object, line: int) -> dict:
    if not isinstance(row, dict) or not isinstance(row.get("messages"), list):
        raise DataError(f"line {line}: expected an object with a messages list")
    messages = row["messages"]
    if [m.get("role") if isinstance(m, dict) else None for m in messages] != list(ROLES):
        raise DataError(f"line {line}: messages must be system, user, assistant in that order")
    for message in messages:
        content = message.get("content")
        if not isinstance(content, str) or not content.strip():
            raise DataError(f"line {line}: every message needs text")
        if len(content) > MAX_MESSAGE_CHARS:
            raise DataError(f"line {line}: a message is longer than {MAX_MESSAGE_CHARS} characters")
    return {"messages": [{"role": m["role"], "content": m["content"]} for m in messages]}


def load_rows(path: str | Path) -> list[dict]:
    """Reads a train.jsonl, refusing anything malformed and dropping exact duplicates."""
    rows: list[dict] = []
    seen: set[str] = set()
    with open(path, "r", encoding="utf-8") as handle:
        for number, raw in enumerate(handle, start=1):
            if not raw.strip():
                continue
            try:
                row = _check_row(json.loads(raw), number)
            except json.JSONDecodeError as error:
                raise DataError(f"line {number}: not valid JSON ({error.msg})") from error
            key = json.dumps(row, sort_keys=True, ensure_ascii=False)
            if key in seen:
                continue
            seen.add(key)
            rows.append(row)
    return rows


def row_key(row: dict) -> str:
    return hashlib.sha256(json.dumps(row, sort_keys=True, ensure_ascii=False).encode("utf-8")).hexdigest()


def dataset_hash(rows: Iterable[dict]) -> str:
    """One fingerprint for a whole dataset, order independent, so the registry can tell what an adapter learned from."""
    digest = hashlib.sha256()
    for key in sorted(row_key(row) for row in rows):
        digest.update(key.encode("ascii"))
    return digest.hexdigest()[:16]


def split(rows: list[dict], validation_fraction: float = 0.1) -> tuple[list[dict], list[dict]]:
    """A fixed split decided by each row's own hash, so adding rows never moves an old row between train and
    validation (which would make two adapters' scores incomparable)."""
    if not 0 < validation_fraction < 0.5:
        raise DataError("validation_fraction must be between 0 and 0.5")
    cutoff = int(validation_fraction * 1000)
    train: list[dict] = []
    validation: list[dict] = []
    for row in rows:
        bucket = int(row_key(row)[:8], 16) % 1000
        (validation if bucket < cutoff else train).append(row)
    if rows and not validation:
        # Very small sets: keep at least one row for checking.
        validation.append(train.pop())
    return train, validation


def require_enough(rows: list[dict], minimum: int) -> None:
    if len(rows) < minimum:
        raise DataError(f"only {len(rows)} examples, need at least {minimum} to learn anything reliable")
