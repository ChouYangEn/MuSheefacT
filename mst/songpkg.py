"""Song package ``.mstz`` and song folders (docs/MST-SPEC.md §14).

A song = original page images (``images/``) + corrected content (``content.mst``, plain MST text whose own line
breaks are the 原稿排版) + named layout presets (``layouts.json``), described by ``manifest.json``. The library keeps
each song as an unzipped folder with exactly these files; a ``.mstz`` is the same files in a ZIP (text DEFLATEd).

Reading a package never trusts it: entry names are checked (zip-slip), every file's sha256 is compared with the
manifest, sizes are counted while decompressing (zip bombs) and the formats are validated. Errors raise
:class:`PackageError` (a ``ValueError``) with a message meant for people.
"""
from __future__ import annotations

import hashlib
import io
import json
import math
import re
import time
import zipfile
from pathlib import Path
from typing import Any

from . import __version__, config

FORMAT = "musheefact-song"
VERSION = 1            # manifest.json "version" (the package format)
LAYOUTS_VERSION = 1    # layouts.json "version"
MANIFEST = "manifest.json"
CONTENT = "content.mst"
LAYOUTS = "layouts.json"
IMAGES = "images"
EXT = ".mstz"
TEXT_ENTRIES = (MANIFEST, CONTENT, LAYOUTS)

_IMAGE_MAGIC: tuple[tuple[bytes, str], ...] = (
    (b"\x89PNG", ".png"), (b"\xff\xd8\xff", ".jpg"), (b"GIF87a", ".gif"), (b"GIF89a", ".gif"),
)
IMAGE_EXTS = (".png", ".jpg", ".jpeg", ".webp", ".gif")
_IMAGE_NAME_RE = re.compile(r"^[\w\-][\w\-.]*$", re.U)
_HEX64 = re.compile(r"^[0-9a-f]{64}$")
_DEFAULTS = {
    "package": {"max_mb": 60, "max_unpacked_mb": 200, "max_files": 300},
    "layouts": {"max_layouts": 20, "density_min": 0.3, "density_max": 2.0, "name_max": 40},
}


class PackageError(ValueError):
    """A package / folder / layouts file that cannot be used (message is shown to the user)."""


def _cfg(section: str) -> dict[str, Any]:
    lib = config.get().get("library", {}) or {}
    return {**_DEFAULTS[section], **(lib.get(section) or {})}


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def text_sha(text: str) -> str:
    """Short fingerprint of a song's text (the library index ``sha``; ``verified.sha`` compares against it)."""
    return hashlib.sha1(text.encode("utf-8")).hexdigest()[:12]


def image_kind(data: bytes) -> str | None:
    """Canonical extension for PNG/JPEG/GIF/WebP bytes (by signature), else None."""
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return ".webp"
    return next((ext for magic, ext in _IMAGE_MAGIC if data.startswith(magic)), None)


def valid_image_name(name: str) -> bool:
    return (bool(_IMAGE_NAME_RE.match(name or "")) and ".." not in name
            and Path(name).suffix.lower() in IMAGE_EXTS and len(name) <= 120)


def dump_json(obj: Any) -> bytes:
    return (json.dumps(obj, ensure_ascii=False, indent=1) + "\n").encode("utf-8")


# ----------------------------------------------------------------------------- layouts.json

def empty_layouts() -> dict[str, Any]:
    return {"version": LAYOUTS_VERSION, "layouts": []}


def _num(v: Any) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)


def _int_list(v: Any, what: str, where: str) -> list[int]:
    if v is None:
        return []
    if not isinstance(v, list) or not all(isinstance(x, int) and not isinstance(x, bool) and x >= 1 for x in v):
        raise PackageError(f"layouts.json：{where} 的 {what} 要是正整數清單")
    return sorted(set(v))


def validate_layouts(data: Any) -> dict[str, Any]:
    """Check a layouts.json object (MST-SPEC §14.3) -> normalised copy (defaults filled, unknown keys kept)."""
    lim = _cfg("layouts")
    if not isinstance(data, dict):
        raise PackageError("layouts.json 要是 JSON 物件 {version, layouts}")
    ver = data.get("version")
    if not isinstance(ver, int) or isinstance(ver, bool) or ver < 1:
        raise PackageError("layouts.json：version 要是正整數")
    if ver > LAYOUTS_VERSION:
        raise PackageError(f"layouts.json 是較新的格式（version {ver}），請更新 MuSheefacT")
    items = data.get("layouts", [])
    if not isinstance(items, list):
        raise PackageError("layouts.json：layouts 要是陣列")
    if len(items) > int(lim["max_layouts"]):
        raise PackageError(f"layouts.json：排版最多 {lim['max_layouts']} 個（有 {len(items)} 個）")
    out_items: list[dict[str, Any]] = []
    names: set[str] = set()
    for i, it in enumerate(items):
        where = f"第 {i + 1} 個排版"
        if not isinstance(it, dict):
            raise PackageError(f"layouts.json：{where} 要是物件")
        name = it.get("name")
        if not isinstance(name, str) or not name.strip() or len(name.strip()) > int(lim["name_max"]):
            raise PackageError(f"layouts.json：{where} 的 name 要是 1–{lim['name_max']} 字的文字")
        name = name.strip()
        if name in names:
            raise PackageError(f"layouts.json：排版名稱重複「{name}」")
        names.add(name)
        where = f"排版「{name}」"
        dens = it.get("density", "auto")
        if dens != "auto" and not (_num(dens) and float(lim["density_min"]) <= dens <= float(lim["density_max"])):
            raise PackageError(f"layouts.json：{where} 的 density 要是 \"auto\" 或 {lim['density_min']}–{lim['density_max']} 的數字")
        fit = it.get("fit")
        if fit is not None:
            pages = fit.get("pages") if isinstance(fit, dict) else None
            if not isinstance(pages, int) or isinstance(pages, bool) or pages < 1:
                raise PackageError(f"layouts.json：{where} 的 fit 要是 null 或 {{\"pages\": 正整數}}")
        spacing = it.get("spacing", {})
        if spacing is None:
            spacing = {}
        if not isinstance(spacing, dict) or not all(isinstance(k, str) and _num(v) for k, v in spacing.items()):
            raise PackageError(f"layouts.json：{where} 的 spacing 要是 {{名稱: 數字}}")
        based = it.get("based_on_sha")
        if based is not None and not (isinstance(based, str) and _HEX64.match(based)):
            raise PackageError(f"layouts.json：{where} 的 based_on_sha 要是 sha256（64 個小寫十六進位字元）或 null")
        norm = dict(it)
        norm.update(name=name, density=dens, fit=dict(fit) if fit else None,
                    breaks=_int_list(it.get("breaks"), "breaks", where),
                    page_breaks=_int_list(it.get("page_breaks"), "page_breaks", where),
                    spacing=dict(spacing), based_on_sha=based)
        out_items.append(norm)
    out = dict(data)
    out.update(version=ver, layouts=out_items)
    return out


def layout_names(layouts: dict[str, Any]) -> list[str]:
    return [it["name"] for it in layouts.get("layouts") or [] if isinstance(it, dict) and it.get("name")]


def measure_index(song: dict[str, Any]) -> list[dict[str, int]]:
    """The global measure numbers of MST-SPEC §14.3 (``breaks``): every measure of the parsed song's melody lines in
    order of appearance (``sections[].lines[]`` → ``measures[]``), across sections, repeats not unrolled; ``>>`` refs,
    chord-lyric and text lines have none. Item ``k`` (0-based) is measure number ``k + 1``: ``{"ln": source row of
    its melody line, "mi": index in that line}``. The renderer counts the same way (static/js/layouts.js measureIndex)."""
    out: list[dict[str, int]] = []
    for sec in song.get("sections") or []:
        for line in sec.get("lines") or []:
            if line.get("type") != "melody":
                continue
            for mi, _m in enumerate(line.get("measures") or []):
                out.append({"ln": int(line.get("src", -1)), "mi": mi})
    return out


def layout_status(text: str, layout: dict[str, Any]) -> dict[str, Any]:
    """How a preset fits the current content: ``stale`` (made for another text: ``based_on_sha`` ≠ sha256 of the
    UTF-8 text, LF or CRLF line ends alike), ``measures`` (count), ``beyond`` (breaks past the last measure: dropped
    when rendering)."""
    from .parser import parse
    count = len(measure_index(parse(text)))
    lf = text.replace("\r\n", "\n")
    shas = {sha256(lf.encode("utf-8")), sha256(lf.replace("\n", "\r\n").encode("utf-8"))}
    based = layout.get("based_on_sha")
    return {"stale": bool(based) and based not in shas, "measures": count,
            "beyond": [b for b in layout.get("breaks") or [] if isinstance(b, int) and b > count]}


# ----------------------------------------------------------------------------- manifest

def build_manifest(base: dict[str, Any] | None, *, sid: str, content: bytes, layouts_bytes: bytes,
                   images: list[tuple[str, bytes]], now: int | None = None, touch: bool = True) -> dict[str, Any]:
    """A manifest for these files: ``base`` fields kept (unknown ones too), title/key/files/images refreshed.

    ``touch`` = set ``updated`` to now (a content/images change); otherwise keep the base's value.
    """
    from .parser import parse
    now = int(time.time()) if now is None else now
    m = dict(base or {})
    try:
        song = parse(content.decode("utf-8"))
        title, key = song["meta"].get("title") or sid, song["key"]["name"]
    except (UnicodeDecodeError, KeyError, TypeError):
        title, key = m.get("title") or sid, m.get("key") or ""
    layouts = json.loads(layouts_bytes.decode("utf-8")) if layouts_bytes else empty_layouts()
    active = m.get("active_layout")
    if active is not None and active not in layout_names(layouts):
        active = None
    files = {CONTENT: sha256(content), LAYOUTS: sha256(layouts_bytes)}
    files.update({f"{IMAGES}/{n}": sha256(b) for n, b in images})
    verified = m.get("verified") if isinstance(m.get("verified"), dict) else None
    m.update(format=FORMAT, version=VERSION, id=sid, title=title, key=key,
             created=int(m.get("created") or now), updated=now if touch or not m.get("updated") else int(m["updated"]),
             app_version=__version__, active_layout=active, verified=verified,
             images=[n for n, _ in images], files=files)
    order = ["format", "version", "id", "title", "key", "created", "updated", "app_version", "active_layout",
             "verified", "images", "files"]
    return {**{k: m[k] for k in order}, **{k: v for k, v in m.items() if k not in order}}


def _check_manifest(m: Any) -> dict[str, Any]:
    if not isinstance(m, dict):
        raise PackageError("manifest.json 要是 JSON 物件")
    if m.get("format") != FORMAT:
        raise PackageError(f"不是 MuSheefacT 歌曲包（manifest.json 的 format 應為 {FORMAT}）")
    ver = m.get("version")
    if not isinstance(ver, int) or isinstance(ver, bool) or ver < 1:
        raise PackageError("manifest.json：version 要是正整數")
    if ver > VERSION:
        raise PackageError(f"這是較新版本的歌曲包（version {ver}），請更新 MuSheefacT")
    files = m.get("files")
    if not isinstance(files, dict) or not all(isinstance(k, str) and isinstance(v, str) and _HEX64.match(v)
                                               for k, v in files.items()):
        raise PackageError("manifest.json：files 要是 {條目: sha256} 物件")
    if m.get("images") is not None and not (isinstance(m["images"], list) and all(isinstance(x, str) for x in m["images"])):
        raise PackageError("manifest.json：images 要是檔名清單")
    return m


# ----------------------------------------------------------------------------- package (zip)

def _zip_time(ts: Any) -> tuple[int, int, int, int, int, int]:
    try:
        t = time.gmtime(max(int(ts), 315532800))  # ZIP cannot store dates before 1980
    except (TypeError, ValueError, OverflowError, OSError):
        t = time.gmtime(315532800)
    return (t.tm_year, t.tm_mon, t.tm_mday, t.tm_hour, t.tm_min, t.tm_sec - t.tm_sec % 2)


def pack(parts: dict[str, Any]) -> bytes:
    """parts {manifest, content: bytes, layouts: dict, images: [(name, bytes)]} -> .mstz bytes (deterministic)."""
    m = parts["manifest"]
    layouts_bytes = parts.get("layouts_bytes") or dump_json(parts.get("layouts") or empty_layouts())
    when = _zip_time(m.get("updated"))
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        def put(name: str, data: bytes, deflate: bool) -> None:
            zi = zipfile.ZipInfo(name, when)
            zi.compress_type = zipfile.ZIP_DEFLATED if deflate else zipfile.ZIP_STORED
            zi.external_attr = 0o644 << 16
            zf.writestr(zi, data, compresslevel=9 if deflate else None)
        put(MANIFEST, dump_json(m), True)
        put(CONTENT, parts["content"], True)
        put(LAYOUTS, layouts_bytes, True)
        for n, b in parts.get("images") or []:
            put(f"{IMAGES}/{n}", b, False)
    return buf.getvalue()


def _unsafe(name: str) -> str | None:
    if not name or name.startswith(("/", "\\")) or "\\" in name or re.match(r"^[A-Za-z]:", name):
        return "絕對路徑"
    if any(ord(c) < 32 or ord(c) == 127 for c in name):
        return "控制字元"
    parts = name.rstrip("/").split("/")
    if any(p in ("", ".", "..") for p in parts):
        return "路徑含 .. 或空段"
    return None


def read_package(data: bytes) -> dict[str, Any]:
    """Validate a .mstz -> {manifest, content: bytes, text, layouts, layouts_bytes, images: [(name, bytes)], ignored}."""
    lim = _cfg("package")
    if len(data) > float(lim["max_mb"]) * 1024 * 1024:
        raise PackageError(f"歌曲包太大（超過 {lim['max_mb']} MB）")
    try:
        zf = zipfile.ZipFile(io.BytesIO(data))
    except (zipfile.BadZipFile, zipfile.LargeZipFile, OSError, ValueError):
        raise PackageError("不是 .mstz 歌曲包（不是 ZIP 檔，或檔案壞了）") from None
    infos = zf.infolist()
    if len(infos) > int(lim["max_files"]):
        raise PackageError(f"歌曲包條目太多（{len(infos)} 個，上限 {lim['max_files']}）")
    budget = int(float(lim["max_unpacked_mb"]) * 1024 * 1024)
    entries: dict[str, bytes] = {}
    seen: set[str] = set()
    ignored: list[str] = []
    for zi in infos:
        name = zi.filename
        why = _unsafe(name)
        if why:
            raise PackageError(f"歌曲包裡有不安全的路徑（{why}）：{name!r}")
        if name in seen:
            raise PackageError(f"歌曲包裡有重複的條目：{name}")
        seen.add(name)
        if zi.flag_bits & 0x1:
            raise PackageError(f"歌曲包有加密的條目（{name}）；MuSheefacT 的歌曲包不加密")
        if zi.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED):
            raise PackageError(f"歌曲包條目 {name} 用了不支援的壓縮法（只接受 STORED／DEFLATE）")
        if name.endswith("/"):
            continue  # directory entries carry nothing
        img = name[len(IMAGES) + 1:] if name.startswith(IMAGES + "/") else None
        if name not in TEXT_ENTRIES and not (img and "/" not in img and valid_image_name(img)):
            ignored.append(name)
            continue
        try:
            with zf.open(zi) as fh:
                blob = fh.read(budget + 1)
        except (zipfile.BadZipFile, OSError, EOFError, ValueError, RuntimeError) as exc:
            raise PackageError(f"歌曲包條目 {name} 讀不出來（檔案壞了：{exc}）") from None
        budget -= len(blob)
        if budget < 0:
            raise PackageError(f"歌曲包解開後太大（超過 {lim['max_unpacked_mb']} MB）")
        entries[name] = blob
    if MANIFEST not in entries:
        raise PackageError("不是 MuSheefacT 歌曲包（缺 manifest.json）")
    try:
        manifest = json.loads(entries.pop(MANIFEST).decode("utf-8"))
    except (UnicodeDecodeError, ValueError):
        raise PackageError("manifest.json 不是合法的 JSON") from None
    manifest = _check_manifest(manifest)
    if CONTENT not in entries:
        raise PackageError("歌曲包缺 content.mst")
    files = manifest["files"]
    for name, blob in entries.items():
        if name not in files:
            raise PackageError(f"歌曲包的 {name} 沒有列在 manifest.json 的 files（可能被改過）")
        if sha256(blob) != files[name]:
            raise PackageError(f"{name} 的 sha256 跟 manifest.json 不符（檔案被改過或壞了）")
    missing = [n for n in files if n not in entries]
    if missing:
        raise PackageError(f"manifest.json 列了但歌曲包裡沒有：{', '.join(missing)}")
    content = entries[CONTENT]
    try:
        text = content.decode("utf-8")
    except UnicodeDecodeError:
        raise PackageError("content.mst 不是 UTF-8 文字") from None
    layouts_bytes = entries.get(LAYOUTS)
    if layouts_bytes is None:
        layouts = empty_layouts()
    else:
        try:
            layouts = json.loads(layouts_bytes.decode("utf-8"))
        except (UnicodeDecodeError, ValueError):
            raise PackageError("layouts.json 不是合法的 JSON") from None
        layouts = validate_layouts(layouts)
    present = [n[len(IMAGES) + 1:] for n in entries if n.startswith(IMAGES + "/")]
    order = [n for n in dict.fromkeys(manifest.get("images") or []) if n in present]
    order += sorted(n for n in present if n not in order)
    images: list[tuple[str, bytes]] = []
    for n in order:
        blob = entries[f"{IMAGES}/{n}"]
        if not image_kind(blob):
            raise PackageError(f"images/{n} 不是支援的圖片（png/jpg/webp/gif）")
        images.append((n, blob))
    if manifest.get("active_layout") not in (None, *layout_names(layouts)):
        manifest["active_layout"] = None
    if manifest.get("verified") is not None and not isinstance(manifest["verified"], dict):
        manifest["verified"] = None
    return {"manifest": manifest, "content": content, "text": text, "layouts": layouts,
            "layouts_bytes": layouts_bytes, "images": images, "ignored": ignored}


# ----------------------------------------------------------------------------- folders

def read_folder(folder: Path) -> dict[str, Any]:
    """A song folder (library layout) -> parts for :func:`pack`. The manifest is refreshed from the files on disk
    (someone may have edited content.mst by hand); a folder with only content.mst gets a new manifest."""
    folder = Path(folder)
    cp = folder / CONTENT
    if not cp.is_file():
        raise PackageError(f"{folder} 不是歌曲資料夾（缺 {CONTENT}）")
    content = cp.read_bytes()
    try:
        text = content.decode("utf-8")
    except UnicodeDecodeError:
        raise PackageError(f"{cp} 不是 UTF-8 文字") from None
    base: dict[str, Any] = {}
    mp = folder / MANIFEST
    if mp.is_file():
        try:
            base = _check_manifest(json.loads(mp.read_text(encoding="utf-8")))
        except ValueError as exc:
            raise PackageError(f"{mp}：{exc}") from None
    lp = folder / LAYOUTS
    if lp.is_file():
        try:
            layouts = validate_layouts(json.loads(lp.read_text(encoding="utf-8")))
        except ValueError as exc:
            raise PackageError(f"{lp}：{exc}") from None
    else:
        layouts = empty_layouts()
    img_dir = folder / IMAGES
    present = sorted(p.name for p in img_dir.iterdir() if p.is_file() and valid_image_name(p.name)) if img_dir.is_dir() else []
    order = [n for n in dict.fromkeys(base.get("images") or []) if n in present]
    order += [n for n in present if n not in order]
    images = [(n, (img_dir / n).read_bytes()) for n in order]
    images = [(n, b) for n, b in images if image_kind(b)]
    from .library import slugify
    sid = slugify(str(base.get("id") or "")) or slugify(folder.name) or "song"
    layouts_bytes = dump_json(layouts)
    changed = (base.get("files") or {}).get(CONTENT) != sha256(content)
    manifest = build_manifest(base, sid=sid, content=content, layouts_bytes=layouts_bytes, images=images,
                              touch=changed or not base)
    return {"manifest": manifest, "content": content, "text": text, "layouts": layouts,
            "layouts_bytes": layouts_bytes, "images": images, "ignored": []}


def _atomic(p: Path, data: bytes) -> None:
    tmp = p.with_name(p.name + ".tmp")
    tmp.write_bytes(data)
    tmp.replace(p)


def write_folder(folder: Path, parts: dict[str, Any]) -> Path:
    """Write parts (from :func:`read_package`) as a song folder; manifest last. -> folder."""
    folder = Path(folder)
    (folder / IMAGES).mkdir(parents=True, exist_ok=True)
    for n, b in parts.get("images") or []:
        _atomic(folder / IMAGES / n, b)
    _atomic(folder / CONTENT, parts["content"])
    _atomic(folder / LAYOUTS, parts.get("layouts_bytes") or dump_json(parts.get("layouts") or empty_layouts()))
    _atomic(folder / MANIFEST, dump_json(parts["manifest"]))
    return folder
