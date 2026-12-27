"""Measuring a model on chats: mean loss on the assistant's reply. torch and transformers are imported lazily, so
the rest of the package (registry, gate, data, cycle) works and is tested without them."""

from __future__ import annotations

import math
from typing import Sequence


def label_ids(prompt_ids: Sequence[int], full_ids: Sequence[int], max_len: int) -> tuple[list[int], list[int]] | None:
    """Input ids and labels for one chat: only the assistant's reply is learned from or scored (the rest is -100).

    Returns None when the chat does not fit, or the reply would be cut off entirely, so it is skipped rather than
    silently trained on half a sentence."""
    prompt_len = len(prompt_ids)
    if list(full_ids[:prompt_len]) != list(prompt_ids):
        # The template changed the prompt part when the reply was added; fall back to the longest common start.
        prompt_len = 0
        while prompt_len < min(len(prompt_ids), len(full_ids)) and prompt_ids[prompt_len] == full_ids[prompt_len]:
            prompt_len += 1
    if len(full_ids) > max_len or len(full_ids) <= prompt_len:
        return None
    ids = list(full_ids)
    labels = [-100] * prompt_len + ids[prompt_len:]
    return ids, labels


def encode_chat(tokenizer, messages: list[dict], max_len: int):
    """Tokenizes one system/user/assistant chat into (input_ids, labels), or None if it does not fit."""
    full = tokenizer.apply_chat_template(messages, tokenize=False)
    prompt = tokenizer.apply_chat_template(messages[:-1], tokenize=False, add_generation_prompt=True)
    full_ids = tokenizer(full, add_special_tokens=False)["input_ids"]
    prompt_ids = tokenizer(prompt, add_special_tokens=False)["input_ids"]
    return label_ids(prompt_ids, full_ids, max_len)


def mean_loss(model, tokenizer, rows: list[dict], max_len: int) -> float:
    """Token-weighted mean loss over the assistant replies in `rows`. Lower is better."""
    import torch

    device = next(model.parameters()).device
    total, count = 0.0, 0
    model.eval()
    with torch.no_grad():
        for row in rows:
            encoded = encode_chat(tokenizer, row["messages"], max_len)
            if encoded is None:
                continue
            ids, labels = encoded
            batch_ids = torch.tensor([ids], device=device)
            batch_labels = torch.tensor([labels], device=device)
            output = model(input_ids=batch_ids, labels=batch_labels)
            tokens = sum(1 for label in labels[1:] if label != -100)
            if tokens:
                total += float(output.loss) * tokens
                count += tokens
    if count == 0:
        raise ValueError("none of the evaluation chats fit in the sequence length")
    return total / count


def perplexity(loss: float) -> float:
    return math.exp(min(loss, 50.0))
