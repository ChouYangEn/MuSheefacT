"""Prompt templates: ``data/prompts/<name>.md`` (preferred) with built-in fallbacks; ``{spec}`` = MST-SPEC sections.

Only ``ocr_rules.md`` exists in data/prompts today; the other templates below are fallbacks that
should move to data/prompts/*.md (same names) — files there override these automatically.
Placeholders use ``{name}``; unknown placeholders are left untouched.
"""
from __future__ import annotations

import re
from functools import lru_cache
from typing import Any

from .. import config, datafiles
from .provider import ProviderUnavailable


class PromptMissing(ProviderUnavailable):
    """A prompt template has neither a data/prompts/<name>.md file nor a built-in fallback."""

FALLBACKS: dict[str, str] = {
    "ocr_page_note": "這是同一首歌的第 {index} 張（共 {total} 張）圖片{cont}。",
    "ocr_page_cont": "，接續前面的內容，不要重複 header（title/key 等）",
    "ocr_whole": "請輸出整張圖的完整 .mst。",
    "ocr_strip_header": ("第一步：只輸出 header（title/subtitle/key/time/tempo/mood/composer/lyricist/copyright…能看到的都寫），"
                         "以及這張圖從上到下的段落名稱清單（每行一個，用 `# 段落: 名稱` 的註解格式）。不要輸出旋律。"),
    "ocr_strip_line": ("已知：{key_line} {time_line}。段落清單：{sections}。{prev}\n現在給你的是整張譜的第 {index} 行（共 {total} 行）。"
                       "只輸出這一行對應的 .mst 內容：若這一行是新段落的開頭，先寫 [段名]；然後是這一行的旋律行（含和弦、小節線）和 w: 歌詞行；"
                       "若是純和弦歌詞行就輸出和弦歌詞行。不要重複 header。"),
    "ocr_strip_prev": "上一行輸出是：\n{prev}\n",
    "ocr_fix": ("下面是你剛才從圖片轉出的 .mst，驗證器找到這些問題：\n{issues}\n\n請對照圖片修正，只修正有問題的地方，"
                "其餘一字不改；輸出完整檔案，只放在 ```mst 圍欄內。\n\n```mst\n{text}\n```"),
    "hint": "\n使用者補充：{hint}\n",
    "spec_intro": "\n\n以下是 MST 格式規格：\n\n{spec}\n",
    "compose": ("你是 MST（Music Sheet Artifact，.mst）樂譜作者。依照使用者的描述寫一份完整的 .mst 檔。"
                "只回傳 ```mst 圍欄內的完整檔案，不要任何說明。第一行寫 `mst: 2`。每小節拍數必須等於拍號（弱起除外）；"
                "不確定的地方在行尾加 `# ? 原因`。\n\n使用者描述：\n{prompt}\n{spec_block}"),
    "fix": ("你是 MST（.mst）樂譜編修助手。依照指示修改下面的檔案。規則：只回傳 ```mst 圍欄內的完整檔案；"
            "所有帶 `# ✓` 的鎖定行必須原文保留、一字不改；對你修改過的行在行尾加 `# @ai` 註解；沒被要求的地方不要改。"
            "\n\n指示：\n{prompt}\n\n目前的檔案：\n```mst\n{text}\n```\n{spec_block}"),
}


def _spec_text() -> str:
    p = config.path("docs") / "MST-SPEC.md"
    return p.read_text(encoding="utf-8") if p.is_file() else ""


@lru_cache(maxsize=16)
def _spec_sections_cached(text: str, nums: tuple[str, ...]) -> str:
    out, keep = [], False
    for line in text.split("\n"):
        m = re.match(r"^##\s+(\d+)(?:\.\d+)?[.\s]", line)
        if m:
            keep = m.group(1) in nums
        elif line.startswith("# "):
            keep = False
        if keep:
            out.append(line)
    return "\n".join(out).strip()


def spec_sections(nums: list[str] | None = None) -> str:
    """Top-level MST-SPEC sections (``## N.`` incl. sub-sections ``## N.x``); default from config."""
    nums = nums or config.get().get("ai", {}).get("prompt_spec_sections") or []
    return _spec_sections_cached(_spec_text(), tuple(str(n) for n in nums))


def load(name: str) -> str:
    try:
        return datafiles.read_text(f"prompts/{name}.md").strip("\n")
    except (OSError, ValueError) as exc:
        if name in FALLBACKS:
            return FALLBACKS[name]
        raise PromptMissing(f"找不到提示詞 prompts/{name}.md（也沒有內建預設）",
                            f"請還原 {datafiles.data_dir() / 'prompts' / (name + '.md')}") from exc


def render(name: str, **values: Any) -> str:
    text = load(name)
    for k, v in values.items():
        text = text.replace("{" + k + "}", str(v))
    return text


def ocr_base(image_index: int = 1, with_spec: bool = True) -> str:
    """OCR rules (data/prompts/ocr_rules.md) + the spec sections."""
    rules = render("ocr_rules", image_index=image_index, line_index="行號")
    return rules + (render("spec_intro", spec=spec_sections()) if with_spec else "")


def spec_block() -> str:
    return render("spec_intro", spec=spec_sections())
