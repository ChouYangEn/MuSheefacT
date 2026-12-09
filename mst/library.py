"""Local file-based song library: <paths.library>/<id>.mst + index.json (+ optional source images)."""
from __future__ import annotations

import hashlib
import json
import re
import time
import unicodedata
from pathlib import Path
from typing import Any

from . import config
from .parser import parse

_ID_RE = re.compile(r"[^\w\-]+", re.UNICODE)
# image signature -> canonical extension (source scans stored next to a song)
_IMAGE_MAGIC: tuple[tuple[bytes, str], ...] = (
    (b"\x89PNG", ".png"), (b"\xff\xd8\xff", ".jpg"), (b"GIF87a", ".gif"), (b"GIF89a", ".gif"),
)
_IMAGE_EXTS = (".png", ".jpg", ".jpeg", ".webp", ".gif")
SCHEMA = 2  # index.json format version; bump only together with a migration in mst/migrate.py


def root() -> Path:
    p = config.path("library")
    p.mkdir(parents=True, exist_ok=True)
    return p


def _index_path() -> Path:
    return root() / config.get().get("library", {}).get("index_file", "index.json")


def slugify(s: str) -> str:
    """Lower-case id made of word chars and ``-``; ``""`` when nothing usable is left (callers decide)."""
    s = unicodedata.normalize("NFKC", s or "").strip().lower()
    s = _ID_RE.sub("-", s).strip("-_")
    return s[:80]


def safe_id(song_id: str) -> str:
    """Validate an id coming from a URL/CLI (no path separators, no traversal, not empty after slugify)."""
    sid = slugify(song_id)
    if not sid or sid in (".", ".."):
        raise ValueError(f"不合法的曲庫 id：{song_id!r}（需含字母、數字或文字）")
    return sid


def load_index() -> dict[str, Any]:
    """The index; ``schema`` = its format version (missing on an existing file = 1, see mst/migrate.py)."""
    p = _index_path()
    if not p.is_file():
        return {"schema": SCHEMA, "songs": {}}
    try:
        data = json.loads(p.read_text(encoding="utf-8"))
        if not isinstance(data, dict) or not isinstance(data.get("songs"), dict):
            return {"schema": SCHEMA, "songs": {}}
        data.setdefault("schema", 1)  # an old index keeps saying so until the migration has run
        return data
    except (ValueError, OSError):
        return rebuild_index()


def _save_index(idx: dict[str, Any]) -> None:
    tmp = _index_path().with_suffix(".tmp")
    tmp.write_text(json.dumps(idx, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")
    tmp.replace(_index_path())


def _entry(sid: str, text: str, extra: dict[str, Any] | None = None) -> dict[str, Any]:
    song = parse(text)
    meta = song["meta"]
    e = {"id": sid, "title": meta.get("title") or sid, "subtitle": meta.get("subtitle") or "", "key": song["key"]["name"],
         "tags": meta.get("tags") or [], "format": song["format"], "file": f"{sid}.mst", "updated": int(time.time()),
         "warnings": len(song["warnings"]), "sha": text_sha(text)}
    e.update(extra or {})
    return e


def text_sha(text: str) -> str:
    """Short fingerprint of a song's text (tells whether it changed after it was verified)."""
    return hashlib.sha1(text.encode("utf-8")).hexdigest()[:12]


def rebuild_index() -> dict[str, Any]:
    idx: dict[str, Any] = {"schema": SCHEMA, "songs": {}}
    for f in sorted(root().glob("*.mst")):
        idx["songs"][f.stem] = _entry(f.stem, f.read_text(encoding="utf-8"))
    _save_index(idx)
    return idx


def list_songs() -> list[dict[str, Any]]:
    return sorted(load_index()["songs"].values(), key=lambda e: -e.get("updated", 0))


def get(song_id: str) -> dict[str, Any] | None:
    sid = safe_id(song_id)
    f = root() / f"{sid}.mst"
    if not f.is_file():
        return None
    entry = load_index()["songs"].get(sid) or _entry(sid, f.read_text(encoding="utf-8"))
    return {"id": sid, "text": f.read_text(encoding="utf-8"), "meta": entry}


def new_id(text: str) -> str:
    meta = parse(text)["meta"]
    base = slugify(meta.get("id") or "") or slugify(meta.get("title") or "") or "song"
    sid, n = base, 2
    while (root() / f"{sid}.mst").exists():
        sid, n = f"{base}-{n}", n + 1
    return sid


def image_kind(data: bytes) -> str | None:
    """Canonical extension for PNG/JPEG/GIF/WebP bytes (by signature), else None."""
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return ".webp"
    return next((ext for magic, ext in _IMAGE_MAGIC if data.startswith(magic)), None)


def _image_name(i: int, name: str, data: bytes) -> str:
    """Stored filename: slugified stem + whitelisted suffix (no ``?``/``:`` → no OSError, no NTFS streams)."""
    kind = image_kind(data or b"")
    if not kind:
        raise ValueError(f"不是支援的圖片格式（png/jpg/webp/gif）：{name}")
    clean = re.sub(r'[:?*<>|"]', "-", name or "")
    suffix = Path(clean).suffix.lower()
    if suffix not in _IMAGE_EXTS:
        suffix = kind
    stem = re.sub(r"[^\w\-]+", "-", Path(clean).stem, flags=re.U).strip("-_")[:60] or "image"
    return f"{i + 1:02d}-{stem.lower()}{suffix}"


def _image_no(name: str) -> int:
    m = re.match(r"^(\d+)-", name)
    return int(m.group(1)) if m else 0


def save(text: str, song_id: str | None = None, images: list[tuple[str, bytes]] | None = None,
         keep_images: list[str] | None = None) -> dict[str, Any]:
    """Create/overwrite a song. images = [(filename, bytes)] stored under <id>.images/ (source scans).

    ``keep_images`` = stored names to retain (unknown names ignored). Without new images and without
    ``keep_images`` the stored images are left as they are; otherwise the result is kept + new (new files are
    numbered after the kept ones, so they never overwrite them) and files no longer listed are removed.
    """
    sid = safe_id(song_id) if song_id else new_id(text)
    idx = load_index()
    old_imgs = list(idx["songs"].get(sid, {}).get("source_images") or [])
    kept = [n for n in dict.fromkeys(keep_images or []) if n in old_imgs]
    start = max([_image_no(n) for n in kept] + [0])
    planned = [(_image_name(start + i, name, data), data) for i, (name, data) in enumerate(images or [])]  # validate first
    (root() / f"{sid}.mst").write_text(text, encoding="utf-8", newline="")
    extra: dict[str, Any] = {}
    if planned or kept:
        img_dir = root() / f"{sid}.images"
        img_dir.mkdir(exist_ok=True)
        for safe, data in planned:
            (img_dir / safe).write_bytes(data)
        extra["source_images"] = kept + [safe for safe, _ in planned]
        for p in img_dir.iterdir():
            if p.is_file() and p.name not in extra["source_images"]:
                p.unlink()
    elif old_imgs:
        extra["source_images"] = old_imgs
    if idx["songs"].get(sid, {}).get("verified"):  # the human check survives saves; it shows as stale once the text differs
        extra["verified"] = idx["songs"][sid]["verified"]
    idx["songs"][sid] = _entry(sid, text, extra)
    _save_index(idx)
    return idx["songs"][sid]


def set_verified(song_id: str, on: bool, note: str = "") -> dict[str, Any] | None:
    """Mark a song as checked by a person (人工檢查通過) against its current text, or clear the mark."""
    sid = safe_id(song_id)
    f = root() / f"{sid}.mst"
    if not f.is_file():
        return None
    idx = load_index()
    text = f.read_text(encoding="utf-8")
    e = idx["songs"].get(sid) or _entry(sid, text)
    if on:
        e["verified"] = {"at": int(time.time()), "sha": text_sha(text), **({"note": note} if note else {})}
    else:
        e.pop("verified", None)
    idx["songs"][sid] = e
    _save_index(idx)
    return e


def verified_state(e: dict[str, Any]) -> dict[str, Any]:
    """-> {verified, verifiedAt, verifiedStale} for the API (stale = the text changed after the check)."""
    v = e.get("verified")
    if not v:
        return {"verified": False}
    if not isinstance(v, dict):  # an old shape the migration has not normalised yet: shown as needing a re-check
        return {"verified": True, "verifiedAt": 0, "verifiedStale": True}
    return {"verified": True, "verifiedAt": int(v.get("at", 0)) * 1000, "verifiedStale": bool(e.get("sha")) and v.get("sha") != e.get("sha")}


def image_path(song_id: str, name: str) -> Path | None:
    """Path of a stored source image, only if ``name`` is listed for the song (no traversal possible)."""
    sid = safe_id(song_id)
    entry = load_index()["songs"].get(sid) or {}
    if name not in (entry.get("source_images") or []) or Path(name).name != name or name in (".", ".."):
        return None
    p = root() / f"{sid}.images" / name
    return p if p.is_file() else None


def delete(song_id: str) -> bool:
    sid = safe_id(song_id)
    f = root() / f"{sid}.mst"
    existed = f.is_file()
    if existed:
        f.unlink()
    img_dir = root() / f"{sid}.images"
    if img_dir.is_dir():
        for p in img_dir.iterdir():
            p.unlink()
        img_dir.rmdir()
    idx = load_index()
    if idx["songs"].pop(sid, None) is not None or existed:
        _save_index(idx)
    return existed


def search(q: str) -> list[dict[str, Any]]:
    ql = (q or "").strip().lower()
    if not ql:
        return list_songs()
    out = []
    for e in list_songs():
        hay = " ".join([e.get("title", ""), e.get("subtitle", ""), " ".join(e.get("tags") or []), e.get("key", "")]).lower()
        if ql in hay:
            out.append(e)
            continue
        f = root() / e["file"]
        if f.is_file() and ql in f.read_text(encoding="utf-8").lower():
            out.append(dict(e, match="text"))
    return out
