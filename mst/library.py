"""Local file-based song library (docs/MST-SPEC.md §14.4).

One folder per song: ``<paths.library>/<id>/{manifest.json, content.mst, layouts.json, images/}`` — the same files
as a ``.mstz`` song package (mst/songpkg.py), unzipped. ``index.json`` is the fast index (``"schema"``), rebuildable
from the folders. The manifest is the source of truth for ``verified`` / ``active_layout`` / ``created``.
"""
from __future__ import annotations

import json
import re
import shutil
import threading
import time
import unicodedata
from pathlib import Path
from typing import Any

from . import config
from . import songpkg as P
from .parser import parse

_ID_RE = re.compile(r"[^\w\-]+", re.UNICODE)
SCHEMA = 3  # index.json format version; bump only together with a migration in mst/migrate.py
_LOCK = threading.RLock()
_READY: set[str] = set()
_KEEP = object()

image_kind = P.image_kind
text_sha = P.text_sha
PackageError = P.PackageError


def root() -> Path:
    p = config.path("library")
    p.mkdir(parents=True, exist_ok=True)
    return p


def _ready() -> Path:
    """The library root, after the adjuster has upgraded an old layout (once per process and folder)."""
    r = root()
    key = str(r.resolve())
    if key not in _READY:
        _READY.add(key)  # first: the migration itself uses this module
        from . import migrate
        v = migrate._lib_version()
        if v is not None and v < SCHEMA:
            migrate.run_pending("library", relocate=False)  # failures restore the backup and are logged
    return r


def _index_path() -> Path:
    return root() / config.get().get("library", {}).get("index_file", "index.json")


def song_dir(song_id: str) -> Path:
    return root() / safe_id(song_id)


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


def _song_dirs() -> list[Path]:
    r = root()
    return sorted(p for p in r.iterdir() if p.is_dir() and not p.name.startswith(".") and (p / P.CONTENT).is_file())


def load_index() -> dict[str, Any]:
    """The index; ``schema`` = its format version (missing on an existing file = 1, see mst/migrate.py)."""
    _ready()
    p = _index_path()
    if not p.is_file():
        return rebuild_index() if _song_dirs() else {"schema": SCHEMA, "songs": {}}
    try:
        data = json.loads(p.read_text(encoding="utf-8"))
        if not isinstance(data, dict) or not isinstance(data.get("songs"), dict):
            return rebuild_index()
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
         "tags": meta.get("tags") or [], "format": song["format"], "file": f"{sid}/{P.CONTENT}", "updated": int(time.time()),
         "warnings": len(song["warnings"]), "sha": text_sha(text)}
    e.update(extra or {})
    return e


def _entry_from(sid: str, text: str, m: dict[str, Any], layouts: dict[str, Any]) -> dict[str, Any]:
    """Index entry for a song folder (manifest fields mirrored so the list needs no folder reads)."""
    extra: dict[str, Any] = {"updated": int(m.get("updated") or time.time()), "created": int(m.get("created") or 0),
                             "active_layout": m.get("active_layout"), "layouts": P.layout_names(layouts)}
    if m.get("images"):
        extra["source_images"] = list(m["images"])
    if m.get("verified"):
        extra["verified"] = m["verified"]
    return _entry(sid, text, extra)


def _read_manifest(d: Path) -> dict[str, Any]:
    try:
        m = json.loads((d / P.MANIFEST).read_text(encoding="utf-8"))
        return m if isinstance(m, dict) else {}
    except (OSError, ValueError):
        return {}


def _read_layouts(d: Path) -> dict[str, Any]:
    try:
        return P.validate_layouts(json.loads((d / P.LAYOUTS).read_text(encoding="utf-8")))
    except (OSError, ValueError):
        return P.empty_layouts()


def _disk_entry(d: Path) -> dict[str, Any]:
    return _entry_from(d.name, (d / P.CONTENT).read_text(encoding="utf-8"), _read_manifest(d), _read_layouts(d))


def rebuild_index() -> dict[str, Any]:
    idx: dict[str, Any] = {"schema": SCHEMA, "songs": {}}
    for d in _song_dirs():
        try:
            idx["songs"][d.name] = _disk_entry(d)
        except (OSError, UnicodeDecodeError):
            continue
    _save_index(idx)
    return idx


def _write_manifest(d: Path, m: dict[str, Any]) -> None:
    P._atomic(d / P.MANIFEST, P.dump_json(m))


def _refresh(sid: str, d: Path, base: dict[str, Any], image_names: list[str], touch: bool = True) -> dict[str, Any]:
    """Rebuild and write the manifest from the files on disk (hashes, title/key, images order)."""
    images = [(n, (d / P.IMAGES / n).read_bytes()) for n in image_names if (d / P.IMAGES / n).is_file()]
    if not (d / P.LAYOUTS).is_file():
        P._atomic(d / P.LAYOUTS, P.dump_json(P.empty_layouts()))
    m = P.build_manifest(base, sid=sid, content=(d / P.CONTENT).read_bytes(),
                         layouts_bytes=(d / P.LAYOUTS).read_bytes(), images=images, touch=touch)
    _write_manifest(d, m)
    return m


def list_songs() -> list[dict[str, Any]]:
    return sorted(load_index()["songs"].values(), key=lambda e: -e.get("updated", 0))


def exists(song_id: str) -> bool:
    return (song_dir(song_id) / P.CONTENT).is_file()


def get(song_id: str) -> dict[str, Any] | None:
    sid = safe_id(song_id)
    idx = load_index()
    d = root() / sid
    if not (d / P.CONTENT).is_file():
        return None
    text = (d / P.CONTENT).read_text(encoding="utf-8")
    entry = idx["songs"].get(sid) or _disk_entry(d)
    return {"id": sid, "text": text, "meta": entry, "layouts": _read_layouts(d)}


def new_id(text: str, base: str | None = None) -> str:
    _ready()
    if not base:
        meta = parse(text)["meta"]
        base = slugify(meta.get("id") or "") or slugify(meta.get("title") or "") or "song"
    sid, n = base, 2
    while (root() / sid).exists() or (root() / f"{sid}.mst").exists():
        sid, n = f"{base}-{n}", n + 1
    return sid


def _image_name(i: int, name: str, data: bytes) -> str:
    """Stored filename: slugified stem + whitelisted suffix (no ``?``/``:`` → no OSError, no NTFS streams)."""
    kind = image_kind(data or b"")
    if not kind:
        raise ValueError(f"不是支援的圖片格式（png/jpg/webp/gif）：{name}")
    clean = re.sub(r'[:?*<>|"]', "-", name or "")
    suffix = Path(clean).suffix.lower()
    if suffix not in P.IMAGE_EXTS:
        suffix = kind
    stem = re.sub(r"[^\w\-]+", "-", Path(clean).stem, flags=re.U).strip("-_")[:60] or "image"
    return f"{i + 1:02d}-{stem.lower()}{suffix}"


def _image_no(name: str) -> int:
    m = re.match(r"^(\d+)-", name)
    return int(m.group(1)) if m else 0


def save(text: str, song_id: str | None = None, images: list[tuple[str, bytes]] | None = None,
         keep_images: list[str] | None = None) -> dict[str, Any]:
    """Create/overwrite a song's content. images = [(filename, bytes)] stored under <id>/images/ (source scans).

    ``keep_images`` = stored names to retain (unknown names ignored). Without new images and without
    ``keep_images`` the stored images are left as they are; otherwise the result is kept + new (new files are
    numbered after the kept ones, so they never overwrite them) and files no longer listed are removed.
    Layouts, ``active_layout``, ``created`` and ``verified`` (shown as stale once the text differs) survive saves.
    """
    with _LOCK:
        sid = safe_id(song_id) if song_id else new_id(text)
        idx = load_index()
        d = root() / sid
        base = _read_manifest(d)
        old_imgs = list(base.get("images") or idx["songs"].get(sid, {}).get("source_images") or [])
        kept = [n for n in dict.fromkeys(keep_images or []) if n in old_imgs]
        start = max([_image_no(n) for n in kept] + [0])
        planned = [(_image_name(start + i, name, data), data) for i, (name, data) in enumerate(images or [])]  # validate first
        d.mkdir(parents=True, exist_ok=True)
        P._atomic(d / P.CONTENT, text.encode("utf-8"))
        img_dir = d / P.IMAGES
        if planned or kept:
            img_dir.mkdir(exist_ok=True)
            for safe, data in planned:
                P._atomic(img_dir / safe, data)
            names = kept + [safe for safe, _ in planned]
            for p in img_dir.iterdir():
                if p.is_file() and p.name not in names:
                    p.unlink()
        else:
            names = old_imgs
        if not base.get("verified") and idx["songs"].get(sid, {}).get("verified"):
            base["verified"] = idx["songs"][sid]["verified"]
        m = _refresh(sid, d, base, names)
        idx["songs"][sid] = _entry_from(sid, text, m, _read_layouts(d))
        _save_index(idx)
        return idx["songs"][sid]


def set_verified(song_id: str, on: bool, note: str = "") -> dict[str, Any] | None:
    """Mark a song as checked by a person (人工檢查通過) against its current text, or clear the mark."""
    sid = safe_id(song_id)
    with _LOCK:
        idx = load_index()
        d = root() / sid
        if not (d / P.CONTENT).is_file():
            return None
        text = (d / P.CONTENT).read_text(encoding="utf-8")
        m = _read_manifest(d) or _refresh(sid, d, {}, list(idx["songs"].get(sid, {}).get("source_images") or []), touch=False)
        m["verified"] = {"at": int(time.time()), "sha": text_sha(text), **({"note": note} if note else {})} if on else None
        _write_manifest(d, m)
        e = _entry_from(sid, text, m, _read_layouts(d))
        e["updated"] = idx["songs"].get(sid, {}).get("updated", e["updated"])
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
    p = root() / sid / P.IMAGES / name
    return p if p.is_file() else None


def delete(song_id: str) -> bool:
    sid = safe_id(song_id)
    with _LOCK:
        idx = load_index()
        d = root() / sid
        existed = (d / P.CONTENT).is_file()
        if d.is_dir() and (existed or (d / P.MANIFEST).is_file()):
            shutil.rmtree(d)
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
        f = root() / e.get("file", f"{e['id']}/{P.CONTENT}")
        if f.is_file() and ql in f.read_text(encoding="utf-8").lower():
            out.append(dict(e, match="text"))
    return out


# ----------------------------------------------------------------------------- layouts (UI: phase B)

def get_layouts(song_id: str) -> dict[str, Any] | None:
    """-> {version, layouts, active_layout} or None when the song does not exist."""
    sid = safe_id(song_id)
    _ready()
    d = root() / sid
    if not (d / P.CONTENT).is_file():
        return None
    return {**_read_layouts(d), "active_layout": _read_manifest(d).get("active_layout")}


def set_layouts(song_id: str, data: dict[str, Any], active_layout: Any = _KEEP) -> dict[str, Any] | None:
    """Replace a song's layout presets (validated, MST-SPEC §14.3). A layout without ``based_on_sha`` is stamped
    with the current content's sha256. ``active_layout``: a layout name, None (= 原稿排版) or omitted (= keep,
    cleared if that layout is gone). Never touches content.mst. -> get_layouts() result."""
    sid = safe_id(song_id)
    with _LOCK:
        idx = load_index()
        d = root() / sid
        if not (d / P.CONTENT).is_file():
            return None
        content_sha = P.sha256((d / P.CONTENT).read_bytes())
        if isinstance(data, dict) and isinstance(data.get("layouts"), list):
            data = {**data, "layouts": [({**it, "based_on_sha": content_sha} if isinstance(it, dict) and "based_on_sha" not in it else it)
                                        for it in data["layouts"]]}
        data = {k: v for k, v in data.items() if k != "active_layout"} if isinstance(data, dict) else data
        layouts = P.validate_layouts(data)
        names = P.layout_names(layouts)
        base = _read_manifest(d)
        if active_layout is not _KEEP:
            if active_layout is not None and active_layout not in names:
                raise ValueError(f"沒有叫「{active_layout}」的排版")
            base["active_layout"] = active_layout
        P._atomic(d / P.LAYOUTS, P.dump_json(layouts))
        m = _refresh(sid, d, base, list(base.get("images") or []))
        idx["songs"][sid] = _entry_from(sid, (d / P.CONTENT).read_text(encoding="utf-8"), m, layouts)
        _save_index(idx)
        return {**layouts, "active_layout": m.get("active_layout")}


def set_active_layout(song_id: str, name: str | None) -> dict[str, Any] | None:
    cur = get_layouts(song_id)
    if cur is None:
        return None
    return set_layouts(song_id, {k: v for k, v in cur.items() if k != "active_layout"}, name)


# ----------------------------------------------------------------------------- .mstz import / export

def export_package(song_id: str) -> tuple[bytes, dict[str, Any]] | None:
    """-> (.mstz bytes, manifest) or None when the song does not exist."""
    sid = safe_id(song_id)
    _ready()
    d = root() / sid
    if not (d / P.CONTENT).is_file():
        return None
    parts = P.read_folder(d)
    parts["manifest"]["id"] = sid
    return P.pack(parts), parts["manifest"]


def is_package(data: bytes, filename: str = "") -> bool:
    return data[:4] == b"PK\x03\x04" or filename.lower().endswith(P.EXT)


def import_file(data: bytes, filename: str = "") -> tuple[dict[str, Any], dict[str, Any]]:
    """Import a .mstz (validated) or a plain .mst as a new song (a taken id gets a new one; nothing is overwritten).

    -> (index entry, info {kind: 'mstz'|'mst', requested_id, ignored}). Raises ValueError (PackageError) on bad input.
    """
    if not is_package(data, filename):
        try:
            text = data.decode("utf-8-sig")
        except UnicodeDecodeError:
            raise PackageError("不是 .mst 文字檔（UTF-8）也不是 .mstz 歌曲包") from None
        if "\x00" in text:
            raise PackageError("不是 .mst 文字檔（UTF-8）也不是 .mstz 歌曲包")
        e = save(text, None)
        return e, {"kind": "mst", "requested_id": None, "ignored": []}
    parts = P.read_package(data)
    m = parts["manifest"]
    want = slugify(str(m.get("id") or "")) or None
    with _LOCK:
        sid = new_id(parts["text"], want)
        layouts_bytes = parts["layouts_bytes"] or P.dump_json(parts["layouts"])
        manifest = P.build_manifest(m, sid=sid, content=parts["content"], layouts_bytes=layouts_bytes,
                                    images=parts["images"], touch=False)
        staging = root() / f".importing-{sid}"
        if staging.exists():
            shutil.rmtree(staging)
        try:
            P.write_folder(staging, {**parts, "layouts_bytes": layouts_bytes, "manifest": manifest})
            staging.replace(root() / sid)
        except OSError:
            shutil.rmtree(staging, ignore_errors=True)
            raise
        idx = load_index()
        idx["songs"][sid] = _entry_from(sid, parts["text"], manifest, parts["layouts"])
        _save_index(idx)
        return idx["songs"][sid], {"kind": "mstz", "requested_id": want, "ignored": parts["ignored"]}
