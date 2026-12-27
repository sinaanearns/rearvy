# Rearvy learning loop

Turns **approved, current, consented** examples into small LoRA adapters, checks each one, and only then makes it
live. It never trains on anything that has been withdrawn, and it switches off any adapter that did.

```
 website (TypeScript)                                   training/ (Python, your GPU)
 ─────────────────────                                  ───────────────────────────────────────────
 people approve examples  ─ consent on? ─▶ npm run learning:export ─▶ data/<hash>/staff/train.jsonl
 (POST /api/learning/examples)                                          manifest.json  (hashes only)
 delete a doc / fact / example, or switch      npm run learning:status ─▶ status.json (revoked hashes)
 learning off  ─▶ examples are tainted/deleted                                │
                                                                              ▼
                                         python -m rearvy_train.cycle --data-dir data/<hash>/staff
                                         1 apply withdrawals: taint + delete adapters that used them
                                         2 split, 3 train a candidate, 4 score candidate / live / base
                                         5 gate: promote only if clearly better and nothing forgotten
                                                                              │
                                                    adapters/<hash>/staff/CURRENT  → the live adapter
```

## What it learns, and what it does not

Style and way of working: how this company greets, phrases, structures replies. **Not facts** (names, prices,
policies): those stay in company memory, where editing or deleting them is instant and complete. The training
rows carry a neutral system prompt and no company name for that reason.

## Rules this folder keeps

- **Consent first.** Learning is off by default. Only the owner can switch it on (`PUT /api/learning/consent`).
  Switching it off deletes every approved example; the next `status` marks every adapter trained on them tainted,
  and `cycle` deletes their files.
- **One company per dataset and per adapter.** Never mixed. Rearvy's own set (`export --rearvy`) is built only from
  the public product documentation.
- **Audience.** `--audience staff` (default) never includes owner-only examples; `public` only public ones.
- **Withdrawn means gone.** An example is withdrawn when it is deleted, when a document or fact it was written from
  is deleted or changed, or when consent is switched off.
- **Nothing is committed.** `data/`, `adapters/`, `runs/` and model files are git-ignored.

## Setup (Windows, NVIDIA RTX 5060 8 GB)

The RTX 5060 is a Blackwell card: it needs a PyTorch build for CUDA 12.8 or newer. This exact setup was verified
on this machine (Python 3.14, `torch 2.11.0+cu128`, transformers 5.20, peft 0.21, bitsandbytes 0.50.2): the smoke
test passed on the GPU in plain half precision and through 4-bit QLoRA. Use a plain venv (not
`--system-site-packages`): leftover global packages such as a different `torchvision` break the imports.

```powershell
cd training
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install torch==2.11.0+cu128 --index-url https://download.pytorch.org/whl/cu128
pip install -r requirements.txt
python -c "import torch; print(torch.cuda.is_available(), torch.cuda.get_device_name(0))"
python scripts/smoke.py --quant 4bit
```

If `bitsandbytes` will not install or run, set `"quantization": "none"` in `configs/default.json` and use a
smaller base model (1.5B fits in 8 GB at half precision with LoRA). Newer PyTorch builds may exist; pick the newest
`+cu128` (or later CUDA) one that `pip index versions torch --index-url ...` lists for your Python.

## Running a turn of the loop

```powershell
# 1. From website/ (needs .env.local): export the data and check what has been withdrawn
npm run learning:export -- --tenant <company id> --audience staff
npm run learning:status -- --tenant <company id> --manifest ../training/data/<hash>/staff/manifest.json

# 2. From training/: apply withdrawals, train, score, gate
python -m rearvy_train.cycle --data-dir data/<hash>/staff --registry adapters --config configs/default.json

# Only apply withdrawals (no training), e.g. nightly
python -m rearvy_train.cycle --data-dir data/<hash>/staff --sync-only
```

Roll back the live adapter: `python -c "from rearvy_train.registry import Registry; print(Registry('adapters').rollback('<hash>/staff'))"`
(`None` means the base model is used).

## Tests

```powershell
python -m unittest discover -s tests          # no GPU, no model needed
python scripts/smoke.py                       # real training with a tiny model, on the GPU if torch sees one
python scripts/smoke.py --quant 4bit          # the same through 4-bit QLoRA (needs bitsandbytes)
```

`smoke.py` runs a whole turn with the real trainer and scorer (train, score candidate / live / base, gate,
promote) and then a simulated withdrawal that must switch the adapter off and delete its files. Passed here on
CPU (155 s), GPU half precision (23 s) and GPU 4-bit QLoRA (37 s).

The website side (consent, approved examples, export, withdrawal) is covered by `npm run eval` in `website/`.

## Not yet done

- Serving the adapters (a GPU host or a client machine): Phase 7.
- Learning from outcomes (draft versus what was actually sent) and preference tuning.
- A screen in the app where the owner switches learning on and reviews examples (the API exists).
