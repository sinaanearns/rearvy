"""LoRA / QLoRA fine-tuning on one chat dataset, and scoring a model with or without an adapter.

Built on transformers + peft (stable APIs). Runs 4-bit (QLoRA) when asked and when bitsandbytes works on the
machine, otherwise plain half precision. Heavy imports happen inside the functions, so importing this module is cheap.
"""

from __future__ import annotations

import inspect
import random
from pathlib import Path

from .evaluate import encode_chat, mean_loss
from .gate import Scores


def _load_model(config: dict, for_training: bool):
    import torch
    from transformers import AutoModelForCausalLM, AutoTokenizer, BitsAndBytesConfig

    name = config["base_model"]
    tokenizer = AutoTokenizer.from_pretrained(name)
    if tokenizer.pad_token is None:
        tokenizer.pad_token = tokenizer.eos_token
    cuda = torch.cuda.is_available()
    dtype = torch.bfloat16 if cuda and torch.cuda.is_bf16_supported() else (torch.float16 if cuda else torch.float32)
    import transformers

    # transformers 5 renamed torch_dtype to dtype.
    kwargs: dict = {("dtype" if int(transformers.__version__.split(".")[0]) >= 5 else "torch_dtype"): dtype}
    if config.get("quantization") == "4bit":
        if not cuda:
            raise RuntimeError("4-bit training needs a CUDA GPU. Set quantization to \"none\" for a CPU run.")
        kwargs["quantization_config"] = BitsAndBytesConfig(
            load_in_4bit=True, bnb_4bit_quant_type="nf4", bnb_4bit_use_double_quant=True, bnb_4bit_compute_dtype=dtype
        )
        kwargs["device_map"] = {"": 0}
    elif cuda:
        kwargs["device_map"] = {"": 0}
    model = AutoModelForCausalLM.from_pretrained(name, **kwargs)
    if for_training and config.get("train", {}).get("gradient_checkpointing", True):
        model.gradient_checkpointing_enable()
        model.config.use_cache = False
    return model, tokenizer


class _Rows:
    def __init__(self, items: list[tuple[list[int], list[int]]]):
        self.items = items

    def __len__(self) -> int:
        return len(self.items)

    def __getitem__(self, index: int) -> dict:
        ids, labels = self.items[index]
        return {"input_ids": ids, "labels": labels}


def train_adapter(config: dict, train_rows: list[dict], val_rows: list[dict], adapter_dir: str | Path) -> dict:
    """Trains one adapter and writes it to `adapter_dir`. Returns the training metrics."""
    import torch
    from peft import LoraConfig, get_peft_model, prepare_model_for_kbit_training
    from transformers import Trainer, TrainingArguments, set_seed

    settings = config["train"]
    set_seed(settings["seed"])
    random.seed(settings["seed"])
    model, tokenizer = _load_model(config, for_training=True)
    if config.get("quantization") == "4bit":
        model = prepare_model_for_kbit_training(model, use_gradient_checkpointing=settings.get("gradient_checkpointing", True))
    lora = config["lora"]
    model = get_peft_model(
        model,
        LoraConfig(r=lora["r"], lora_alpha=lora["alpha"], lora_dropout=lora["dropout"], target_modules=lora["target_modules"], bias="none", task_type="CAUSAL_LM"),
    )

    max_len = config["max_seq_length"]
    encoded = [encode_chat(tokenizer, row["messages"], max_len) for row in train_rows]
    items = [item for item in encoded if item is not None]
    if not items:
        raise RuntimeError("no training chat fits in max_seq_length")
    pad = tokenizer.pad_token_id

    def collate(batch: list[dict]) -> dict:
        longest = max(len(item["input_ids"]) for item in batch)
        ids = [item["input_ids"] + [pad] * (longest - len(item["input_ids"])) for item in batch]
        labels = [item["labels"] + [-100] * (longest - len(item["labels"])) for item in batch]
        attention = [[1] * len(item["input_ids"]) + [0] * (longest - len(item["input_ids"])) for item in batch]
        return {"input_ids": torch.tensor(ids), "labels": torch.tensor(labels), "attention_mask": torch.tensor(attention)}

    cuda = torch.cuda.is_available()
    # transformers 5 replaced warmup_ratio with a fractional warmup_steps.
    accepted = set(inspect.signature(TrainingArguments.__init__).parameters)
    warmup = {"warmup_ratio": settings["warmup_ratio"]} if "warmup_ratio" in accepted else {"warmup_steps": settings["warmup_ratio"]}
    arguments = TrainingArguments(
        output_dir=str(Path(adapter_dir).parent / "trainer"),
        per_device_train_batch_size=settings["batch_size"],
        gradient_accumulation_steps=settings["grad_accum"],
        num_train_epochs=settings["epochs"],
        learning_rate=settings["learning_rate"],
        **warmup,
        weight_decay=settings["weight_decay"],
        lr_scheduler_type="cosine",
        logging_steps=5,
        save_strategy="no",
        report_to=[],
        bf16=cuda and torch.cuda.is_bf16_supported(),
        fp16=cuda and not torch.cuda.is_bf16_supported(),
        gradient_checkpointing=settings.get("gradient_checkpointing", True),
        remove_unused_columns=False,
        seed=settings["seed"],
        use_cpu=not cuda,
    )
    trainer = Trainer(model=model, args=arguments, train_dataset=_Rows(items), data_collator=collate)
    result = trainer.train()
    model.save_pretrained(str(adapter_dir))
    tokenizer.save_pretrained(str(adapter_dir))
    return {"train_loss": float(result.training_loss), "train_rows_used": len(items), "steps": int(result.global_step)}


def score(config: dict, adapter_dir: str | Path | None, val_rows: list[dict], guard_rows: list[dict]) -> Scores:
    """Loss on the validation set and on the general-question guard set, for the base model or base + adapter."""
    model, tokenizer = _load_model(config, for_training=False)
    if adapter_dir is not None:
        from peft import PeftModel

        model = PeftModel.from_pretrained(model, str(adapter_dir))
    max_len = config["max_seq_length"]
    result = Scores(val_loss=mean_loss(model, tokenizer, val_rows, max_len), guard_loss=mean_loss(model, tokenizer, guard_rows, max_len))
    del model
    try:
        import torch

        torch.cuda.empty_cache()
    except Exception:  # noqa: BLE001 - freeing memory is best effort
        pass
    return result
