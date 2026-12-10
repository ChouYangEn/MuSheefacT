"""Server-side safety net for OCR: every finished job is also written to disk so a result is never lost.

Layout: ``<paths.cache>/ocr-results/<UTC yyyymmdd-hhmmss>-<job id>/`` with ``result.mst`` (the text),
``meta.json`` ({id, job_id, created, title, key, notes, warnings, model, provider, mode, hint, images[],
library_id?, retried, fix_error}) and the page images as uploaded (``01-<name>``, ``02-<name>``…).
Only the newest ``ai.ocr.keep_results`` (50) folders are kept. ``library_id`` is filled in when the result is
saved to the library through :func:`save_to_library` (idempotent, so a result is saved at most once).
"""
from __future__ import annotations

import json
import re
import shutil
import threading
import time
from pathlib import Path
from typing import Any

from . import config
from . import library as L

_RID_RE = re.compile(r"^[0-9]{8}-[0-9]{6}-[0-9a-z]{1,40}$")
_lock = threading.Lock()


def root() -> Path:
    return config.path("cache") / "ocr-results"


def keep_count() -> int:
    try:
        return max(1, int(config.get().get("ai", {}).get("ocr", {}).get("keep_results", 50)))
    except (TypeError, ValueError):
        return 50


def _dir(rid: str) -> Path | None:
    if not isinstance(rid, str) or not _RID_RE.match(rid):
        return None
    d = root() / rid
    return d if (d / "meta.json").is_file() else None


def _image_name(i: int, name: str, data: bytes) -> str:
    kind = L.image_kind(data) or ".bin"
    stem = re.sub(r"[^\w\-]+", "-", Path(name or "").stem, flags=re.UNICODE).strip("-")[:40] or "page"
    return f"{i + 1:02d}-{stem}{kind}"


def save(job_id: str, result: dict[str, Any], images: list[tuple[str, bytes]], *, mode: str | None = None,
         hint: str = "") -> str:
    """Write one finished OCR result (+ its page images); prune old ones. -> result id (folder name)."""
    text = str(result.get("text") or "")
    created = time.time()
    safe_job = re.sub(r"[^0-9a-z]", "", str(job_id).lower())[:40] or "sync"
    rid = time.strftime("%Y%m%d-%H%M%S", time.gmtime(created)) + "-" + safe_job
    with _lock:
        d = root() / rid
        n = 2
        while d.exists():  # two sync calls in the same second
            rid = f"{rid.rsplit('-', 1)[0]}-{safe_job}{n}"
            d = root() / rid
            n += 1
        d.mkdir(parents=True)
        (d / "result.mst").write_text(text, encoding="utf-8", newline="")
        names = []
        for i, (name, data) in enumerate(images):
            fn = _image_name(i, name, data)
            (d / fn).write_bytes(data)
            names.append(fn)
        meta = {"id": rid, "job_id": str(job_id), "created": created, **_summary(text), "model": result.get("model"),
                "provider": result.get("provider"), "mode": mode, "hint": hint, "images": names,
                "image_names": [n for n, _ in images], "retried": result.get("retried", 0),
                "fix_error": result.get("fix_error") or "", "library_id": None}
        _write_meta(d, meta)
        prune()
    return rid


def _summary(text: str) -> dict[str, Any]:
    try:
        from .parser import parse
        song = parse(text)
        return {"title": song["meta"].get("title") or "", "key": song["key"]["name"], "notes": song.get("notesCount", 0),
                "warnings": len(song["warnings"])}
    except Exception:  # a broken result is still worth keeping
        return {"title": "", "key": "", "notes": 0, "warnings": 0}


def _write_meta(d: Path, meta: dict[str, Any]) -> None:
    tmp = d / "meta.json.tmp"
    tmp.write_text(json.dumps(meta, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    tmp.replace(d / "meta.json")


def _read_meta(d: Path) -> dict[str, Any] | None:
    try:
        return json.loads((d / "meta.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def _all_dirs() -> list[Path]:
    r = root()
    if not r.is_dir():
        return []
    return sorted((p for p in r.iterdir() if p.is_dir() and _RID_RE.match(p.name)), key=lambda p: p.name, reverse=True)


def prune() -> int:
    """Delete all but the newest ``keep_results`` folders. -> number removed."""
    removed = 0
    for p in _all_dirs()[keep_count():]:
        shutil.rmtree(p, ignore_errors=True)
        removed += 1
    return removed


def list_results(limit: int | None = None, job_id: str | None = None) -> list[dict[str, Any]]:
    """Newest first: the meta of each kept result (no text)."""
    out = []
    for d in _all_dirs():
        m = _read_meta(d)
        if not m or (job_id and m.get("job_id") != job_id):
            continue
        out.append(m)
        if limit and len(out) >= limit:
            break
    return out


def get(rid: str) -> dict[str, Any] | None:
    """meta + ``text``; None when unknown."""
    d = _dir(rid)
    m = _read_meta(d) if d else None
    if not m or not d:
        return None
    try:
        m["text"] = (d / "result.mst").read_text(encoding="utf-8")
    except OSError:
        m["text"] = ""
    return m


def image_path(rid: str, name: str) -> Path | None:
    d = _dir(rid)
    m = _read_meta(d) if d else None
    if not m or not d or name not in (m.get("images") or []):
        return None
    p = d / name
    return p if p.is_file() else None


def save_to_library(rid: str) -> tuple[dict[str, Any], bool] | None:
    """Save a kept result to the library (text + page images), unverified. Idempotent: when the result was saved
    before and that song still exists, return it. -> (library entry, created) or None when ``rid`` is unknown."""
    with _lock:
        d = _dir(rid)
        m = _read_meta(d) if d else None
        if not m or not d:
            return None
        lib_id = m.get("library_id")
        if lib_id:
            try:
                e = L.get(L.safe_id(lib_id))
            except ValueError:
                e = None
            if e:
                return e, False
        text = (d / "result.mst").read_text(encoding="utf-8")
        imgs = [(n, (d / n).read_bytes()) for n in (m.get("images") or []) if (d / n).is_file() and L.image_kind((d / n).read_bytes())]
        e = L.save(text, None, imgs)
        m["library_id"] = e["id"]
        _write_meta(d, m)
        return e, True
