"""Deterministic fake provider for tests and offline demos.

- If the prompt contains an ```mst fenced block, that block is echoed back (fix mode keeps the text).
- Otherwise a fixed tiny v2 song is returned (with a ``# @src`` tag per image) so OCR/compose
  pipelines can be exercised end-to-end without any AI.
"""
from __future__ import annotations

import hashlib
import re
from typing import Any

from ..provider import Completion

_FENCE = re.compile(r"```mst\s*\n([\s\S]*?)```")


class EchoProvider:
    name = "echo"
    supports_images = True

    def __init__(self, cfg: dict[str, Any]) -> None:
        self.cfg = cfg

    def available(self) -> tuple[bool, str]:
        return True, "測試用假 provider（固定輸出）"

    def complete(self, prompt: str, *, images: Any = (), model: str | None = None, system: str | None = None,
                 json_schema: dict[str, Any] | None = None, max_tokens: int | None = None) -> Completion:
        blocks = _FENCE.findall(prompt)
        if blocks:
            body = blocks[-1].rstrip("\n")
        else:
            n = max(1, len(images or ()))
            digest = hashlib.sha1(prompt.encode("utf-8")).hexdigest()[:6]
            lines = ["mst: 2", "title: Echo", "key: C", "time: 4/4", "", "[Echo]"]
            for i in range(n):
                lines.append(f"| [C] 1 2 3 4 | [G] 5 - - - |   # @src image={i + 1} line=1")
                lines.append("w: 一 二 三 四 五")
            lines.append(f"# echo {digest}")
            body = "\n".join(lines)
        return Completion(text=f"```mst\n{body}\n```", model=model or "echo", cost_usd=0.0)


def make(cfg: dict[str, Any]) -> EchoProvider:
    return EchoProvider(cfg)
