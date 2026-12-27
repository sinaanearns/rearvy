"""The promotion gate: a new adapter goes live only if it is clearly better and has not forgotten the basics.

All losses are measured on the SAME validation set (the candidate's), for the candidate, the live adapter (if any)
and the plain base model, so the numbers are comparable. Standard library only.
"""

from __future__ import annotations

from dataclasses import dataclass, field


@dataclass
class Scores:
    """Mean loss on a fixed set of questions. Lower is better."""

    val_loss: float
    guard_loss: float


@dataclass
class Decision:
    promote: bool
    reasons: list[str] = field(default_factory=list)


def decide(
    candidate: Scores,
    base: Scores,
    current: Scores | None,
    *,
    rows: int,
    min_rows: int = 50,
    margin: float = 0.02,
    guard_tolerance: float = 0.15,
) -> Decision:
    reasons: list[str] = []
    if rows < min_rows:
        reasons.append(f"only {rows} training examples; need {min_rows}")
    # Better than the best we already have (the live adapter, or the base model if there is none).
    reference_name, reference = ("the live adapter", current) if current else ("the base model", base)
    # Base is always a reference too: an adapter that is worse than no adapter is never shipped.
    best = min(reference.val_loss, base.val_loss)
    if not candidate.val_loss < best * (1 - margin):
        reasons.append(f"validation loss {candidate.val_loss:.4f} is not at least {margin:.0%} better than {min(reference.val_loss, base.val_loss):.4f} ({reference_name})")
    # It must not have forgotten general ability while learning the company's way of working.
    if candidate.guard_loss > base.guard_loss * (1 + guard_tolerance):
        reasons.append(f"general-question loss {candidate.guard_loss:.4f} is more than {guard_tolerance:.0%} worse than the base model's {base.guard_loss:.4f}")
    return Decision(promote=not reasons, reasons=reasons)
