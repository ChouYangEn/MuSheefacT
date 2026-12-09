"""AI compose (description -> .mst) and fix (instruction + existing .mst) with ``# ✓`` lock preservation."""
from __future__ import annotations

import difflib
import re
from typing import Any

from .. import config
from ..parser import split_comment
from ..validate import validate
from . import prompts, registry
from .ocr import extract_mst

# (?!\w) instead of \b: ✓/✔ are not word characters, so \b after them never matches.
_LOCK = re.compile(r"#\s*(✓|✔|ok|done|確認|已確認)(?!\w)", re.I)


def locked_lines(text: str) -> list[tuple[int, str]]:
    """(index, line) for every line whose trailing comment locks it (``# ✓`` ...)."""
    out = []
    for i, ln in enumerate(text.split("\n")):
        com = split_comment(ln)["comment"]
        if com and not com["uncertain"] and _LOCK.search(com["raw"]):
            out.append((i, ln))
    return out


def restore_locked(original: str, new: str) -> tuple[str, int]:
    """Put back locked lines the model changed or dropped (replace the most similar line, else insert)."""
    new_lines = new.rstrip("\n").split("\n")
    restored = 0
    present = set(new_lines)
    for idx, ln in locked_lines(original):
        if ln in present:
            continue
        body = split_comment(ln)["body"].strip()
        best, score = None, 0.0
        for j, cand in enumerate(new_lines):
            r = difflib.SequenceMatcher(None, split_comment(cand)["body"].strip(), body).ratio()
            if r > score:
                best, score = j, r
        if best is not None and score >= 0.5:
            new_lines[best] = ln
        else:
            new_lines.insert(min(idx, len(new_lines)), ln)
        restored += 1
    return "\n".join(new_lines) + "\n", restored


def annotate_changes(original: str, new: str, model: str) -> str:
    """Append ``# @ai model=...`` to content lines that are new/changed and carry no comment yet."""
    old = set(original.split("\n"))
    out = []
    for ln in new.rstrip("\n").split("\n"):
        t = ln.strip()
        is_content = "|" in t or "[" in t
        if t and ln not in old and is_content and not split_comment(ln)["comment"]:
            ln = f"{ln}   # @ai model={model}"
        out.append(ln)
    return "\n".join(out) + "\n"


def compose(prompt: str, text: str | None = None, *, provider: str | None = None, model: str | None = None) -> dict[str, Any]:
    """Write a new song (``text`` None) or fix ``text`` following ``prompt``. Returns {text, model, issues, restored_locked}."""
    cfg = config.get()["ai"]
    prov = registry.get(provider)
    model = model or cfg.get("model", {}).get("compose")
    if text:
        full = prompts.render("fix", prompt=prompt, text=text.rstrip("\n"), spec_block=prompts.spec_block())
    else:
        full = prompts.render("compose", prompt=prompt, spec_block=prompts.spec_block())
    r = prov.complete(full, model=model)
    out = extract_mst(r.text)
    restored = 0
    if text:
        out, restored = restore_locked(text, out)
        if cfg.get("compose", {}).get("annotate_changes", True):
            out = annotate_changes(text, out, r.model or model or "ai")
    res = validate(out)
    return {"text": out, "model": r.model or model, "provider": prov.name, "issues": res["issues"], "counts": res["counts"],
            "restored_locked": restored, "cost_usd": r.cost_usd}
