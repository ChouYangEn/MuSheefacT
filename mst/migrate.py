"""The adjuster: keeps user data working across versions (data migrations).

Every store that outlives a program version carries a schema number:

==========  ==========================================  =================  ==========
store       where                                       version field      missing =
==========  ==========================================  =================  ==========
library     ``<paths.library>/index.json``              ``"schema"``       1
config      ``config.local.json``                       ``"config_version"`` 1
browser     localStorage (``static/js/migrate.js``)     ``mst.schema``     0
==========  ==========================================  =================  ==========

``MIGRATIONS`` is an ordered registry ``(store, from, to, description, fn)``. :func:`run_pending` applies the
pending steps of each store in order. Before touching anything it copies the store's files to
``<paths.cache>/backups/<UTC timestamp>/<store>/``; each step is written to disk and stamped with its version as
it completes; if any step fails the backup is copied back (the store ends exactly as it was) and the error is
reported. Every run is appended to ``<paths.cache>/migrations.log``. Running again is a no-op.

Before the versioned steps, :func:`relocate_library` moves a library from the old in-program location
(``data/library/``) to the new default under Documents (see docs/HANDOVER.md).

**Rule:** every future change to a persisted data format ships a migration here (or in static/js/migrate.js)
plus a test with old-data fixtures (tests/test_migrate.py).
"""
from __future__ import annotations

import json
import shutil
import time
import traceback
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable

from . import config

from .library import SCHEMA as LIBRARY_SCHEMA  # noqa: E402  (index.json format version)
CONFIG_VERSION = 2
MOVED_NOTE = "MOVED.txt"
_TS_FMT = "%Y%m%dT%H%M%SZ"


# ----------------------------------------------------------------------------- stores

@dataclass
class Store:
    """One kind of persisted data: how to read its version, load/save it, and which files to back up."""
    name: str
    target: int
    version: Callable[[], int | None]          # None = nothing stored (fresh install) -> nothing to do
    load: Callable[[], Any]
    save: Callable[[Any, int], None]           # save(state, new_version)
    files: Callable[[], list[Path]]            # what a backup must contain (files or folders)


@dataclass
class Migration:
    store: str
    from_version: int
    to_version: int
    description: str
    fn: Callable[[Any], Any]                   # state -> new state (may also return a list of change notes)


@dataclass
class Report:
    dry_run: bool = False
    ran: list[dict[str, Any]] = field(default_factory=list)
    pending: list[dict[str, Any]] = field(default_factory=list)
    errors: list[dict[str, Any]] = field(default_factory=list)
    notices: list[dict[str, Any]] = field(default_factory=list)
    backup: str | None = None
    relocation: dict[str, Any] | None = None

    def as_dict(self) -> dict[str, Any]:
        return {"dry_run": self.dry_run, "ran": self.ran, "pending": self.pending, "errors": self.errors,
                "notices": self.notices, "backup": self.backup, "relocation": self.relocation,
                "ok": not self.errors}


def _read_json(p: Path) -> Any:
    return json.loads(p.read_text(encoding="utf-8"))


def _write_json(p: Path, data: Any, indent: int = 1) -> None:
    tmp = p.with_name(p.name + ".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=indent) + "\n", encoding="utf-8", newline="\n")
    tmp.replace(p)


# --- library -----------------------------------------------------------------

def _lib_dir() -> Path:
    return config.path("library")


def _lib_index() -> Path:
    return _lib_dir() / config.get().get("library", {}).get("index_file", "index.json")


def _lib_version() -> int | None:
    idx = _lib_index()
    if idx.is_file():
        try:
            data = _read_json(idx)
        except (OSError, ValueError):
            return 1  # unreadable index: the v1->v2 step rebuilds what it can
        return int(data.get("schema", 1)) if isinstance(data, dict) else 1
    d = _lib_dir()
    return 1 if d.is_dir() and any(d.glob("*.mst")) else None


def _lib_load() -> dict[str, Any]:
    try:
        data = _read_json(_lib_index())
        if isinstance(data, dict) and isinstance(data.get("songs"), dict):
            return data
    except (OSError, ValueError):
        pass
    return {"songs": {}}


def _lib_save(idx: dict[str, Any], version: int) -> None:
    idx["schema"] = version
    _lib_dir().mkdir(parents=True, exist_ok=True)
    _write_json(_lib_index(), idx)


def _norm_verified(v: Any, entry: dict[str, Any]) -> dict[str, Any] | None:
    """Old/odd ``verified`` shapes -> {at: seconds, sha: str|None, note?}. sha None = shows as 'needs re-check'."""
    if v is None or v is False or v == "" or v == 0:
        return None
    if isinstance(v, dict):
        out = dict(v)
        at = out.get("at", entry.get("updated", 0))
        try:
            at = int(at)
        except (TypeError, ValueError):
            at = int(entry.get("updated", 0) or 0)
        out["at"] = at // 1000 if at > 10 ** 12 else at  # milliseconds -> seconds
        out.setdefault("sha", None)
        return out
    if isinstance(v, bool) or isinstance(v, str):
        return {"at": int(entry.get("updated", 0) or 0), "sha": None}
    if isinstance(v, (int, float)):
        at = int(v)
        return {"at": at // 1000 if at > 10 ** 12 else at, "sha": None}
    return None


def library_v1_to_v2(idx: dict[str, Any]) -> tuple[dict[str, Any], list[str]]:
    """Fingerprint every entry (``sha``), normalise ``verified``, fill ``file``, index .mst files missing from it."""
    from . import library as L
    notes: list[str] = []
    songs = idx.setdefault("songs", {})
    d = _lib_dir()
    for f in sorted(d.glob("*.mst")) if d.is_dir() else []:
        if f.stem not in songs:
            try:
                songs[f.stem] = L._entry(f.stem, f.read_text(encoding="utf-8"), {"file": f"{f.stem}.mst"})
                notes.append(f"{f.stem}: 補進索引")
            except (OSError, UnicodeDecodeError) as exc:
                notes.append(f"{f.stem}: 讀不到，略過（{exc}）")
    for sid, e in songs.items():
        if not isinstance(e, dict):
            continue
        e.setdefault("id", sid)
        e.setdefault("file", f"{sid}.mst")
        f = d / e["file"]
        if not e.get("sha") and f.is_file():
            e["sha"] = L.text_sha(f.read_text(encoding="utf-8"))
            notes.append(f"{sid}: 加上指紋 sha")
        if "verified" in e:
            nv = _norm_verified(e["verified"], e)
            if nv != e["verified"]:
                notes.append(f"{sid}: 人工檢查標記改成新格式" if nv else f"{sid}: 移除空的人工檢查標記")
            if nv:
                e["verified"] = nv
            else:
                e.pop("verified")
    return idx, notes


_DRY_RUN = False  # set by run_pending(dry_run=True): steps that move files only describe what they would do


def library_v2_to_v3(idx: dict[str, Any]) -> tuple[dict[str, Any], list[str]]:
    """Flat ``<id>.mst`` + ``<id>.images/`` -> one folder per song ``<id>/{manifest.json, content.mst, layouts.json,
    images/}`` (MST-SPEC §14.4). Per song: copy into ``.<id>.migrating`` -> verify (sha256, image count) -> rename to
    ``<id>/`` -> remove the old files. The content stays byte for byte (it is the 原稿排版; songs re-flowed with the
    排版 tool cannot be told apart), layouts start empty, ``verified``/``source_images``/``updated`` move into the
    manifest. A song already converted (an interrupted earlier run) only gets its leftovers removed. Any failure
    raises, and run_pending restores the whole library folder from the backup."""
    from . import library as L
    from . import songpkg as P
    notes: list[str] = []
    d = _lib_dir()
    songs = idx.setdefault("songs", {})
    if not d.is_dir():
        return idx, notes
    for f in sorted(d.glob("*.mst")):
        if f.stem not in songs:
            songs[f.stem] = {"id": f.stem}
            notes.append(f"{f.stem}: 補進索引")
    for sub in sorted(p for p in d.iterdir() if p.is_dir() and not p.name.startswith(".") and (p / P.CONTENT).is_file()):
        if sub.name not in songs and not (d / f"{sub.name}.mst").is_file():
            if not _DRY_RUN:
                songs[sub.name] = L._disk_entry(sub)
            notes.append(f"{sub.name}: 資料夾補進索引")
    for sid in list(songs):
        e = songs[sid]
        if not isinstance(e, dict):
            songs.pop(sid)
            notes.append(f"{sid}: 索引條目壞了，移除")
            continue
        flat, old_imgs, folder = d / f"{sid}.mst", d / f"{sid}.images", d / sid
        if not flat.is_file():
            if (folder / P.CONTENT).is_file():
                if not _DRY_RUN:
                    songs[sid] = {**e, **L._disk_entry(folder)}
                continue
            songs.pop(sid)
            notes.append(f"{sid}: 找不到 {sid}.mst，從索引移除")
            continue
        raw = flat.read_bytes()
        text = flat.read_text(encoding="utf-8")  # same reading as the old library (its sha / verified.sha)
        if (folder / P.CONTENT).is_file() and (folder / P.MANIFEST).is_file() and (folder / P.CONTENT).read_bytes() == raw:
            if not _DRY_RUN:
                flat.unlink()
                if old_imgs.is_dir():
                    shutil.rmtree(old_imgs)
                songs[sid] = {**e, **L._disk_entry(folder)}
            notes.append(f"{sid}: 已經是資料夾，清掉舊檔")
            continue
        if folder.exists():
            raise RuntimeError(f"{sid}: 已有同名的資料夾 {folder}（內容不同），沒有轉換；請先把它改名或移走")
        listed = [n for n in (e.get("source_images") or []) if isinstance(n, str)]
        present = sorted(p.name for p in old_imgs.iterdir() if p.is_file()) if old_imgs.is_dir() else []
        images: list[tuple[str, bytes]] = []
        for n in [n for n in listed if n in present] + [n for n in present if n not in listed]:
            b = (old_imgs / n).read_bytes()
            if not P.image_kind(b):
                notes.append(f"{sid}: {n} 不是圖片，沒有搬（在備份裡）")
                continue
            name = n if P.valid_image_name(n) else L._image_name(len(images), n, b)
            images.append((name, b))
        for n in listed:
            if n not in present:
                notes.append(f"{sid}: 索引列的圖片 {n} 不存在，略過")
        msg = f"{sid}: 轉成資料夾（{len(images)} 張原稿圖片{'、人工檢查標記' if e.get('verified') else ''}）"
        if _DRY_RUN:
            notes.append(msg)
            continue
        mtime = int(flat.stat().st_mtime)
        base = {"created": int(e.get("created") or e.get("updated") or mtime), "updated": int(e.get("updated") or mtime),
                "active_layout": None, "verified": e["verified"] if isinstance(e.get("verified"), dict) else None}
        layouts_bytes = P.dump_json(P.empty_layouts())
        m = P.build_manifest(base, sid=sid, content=raw, layouts_bytes=layouts_bytes, images=images, touch=False)
        staging = d / f".{sid}.migrating"
        if staging.exists():
            shutil.rmtree(staging)
        P.write_folder(staging, {"content": raw, "layouts_bytes": layouts_bytes, "images": images, "manifest": m})
        # verify the copy before anything is removed
        if P.sha256((staging / P.CONTENT).read_bytes()) != P.sha256(raw):
            raise RuntimeError(f"{sid}: 複製後 content.mst 的 sha256 不符")
        copied = sorted(p.name for p in (staging / P.IMAGES).iterdir() if p.is_file())
        if copied != sorted(n for n, _ in images) or any(
                P.sha256((staging / P.IMAGES / n).read_bytes()) != P.sha256(b) for n, b in images):
            raise RuntimeError(f"{sid}: 複製後圖片數量或內容不符（{len(copied)}／{len(images)}）")
        staging.rename(folder)
        flat.unlink()
        if old_imgs.is_dir():
            shutil.rmtree(old_imgs)
        new = L._entry_from(sid, text, m, P.empty_layouts())
        merged = {k: v for k, v in e.items() if k not in ("verified", "source_images", "file")}
        merged.update(new)
        songs[sid] = merged
        notes.append(msg)
    return idx, notes


# --- config.local.json ---------------------------------------------------------

def _cfg_file() -> Path:
    return config.LOCAL_FILE


def _cfg_version() -> int | None:
    p = _cfg_file()
    if not p.is_file():
        return None
    try:
        data = _read_json(p)
    except (OSError, ValueError):
        return None  # a broken local config is the user's to fix; never rewrite it
    return int(data.get("config_version", 1)) if isinstance(data, dict) else None


def _cfg_save(data: dict[str, Any], version: int) -> None:
    data["config_version"] = version
    _write_json(_cfg_file(), data, indent=2)


# signatures that were the shipped default under the project's earlier names
OLD_DEFAULT_SIGNATURES = {f"{n} ‧ 僅供個人學習使用" for n in ("MuSheefect", "MuSheefecT", "MuSheetfacT", "Mustisheet")}


def config_v1_to_v2(data: dict[str, Any]) -> tuple[dict[str, Any], list[str]]:
    """Drop values that are just an old shipped default under a former project name (so the current one applies)."""
    notes: list[str] = []
    render = data.get("render")
    if isinstance(render, dict) and render.get("signature") in OLD_DEFAULT_SIGNATURES:
        notes.append(f"render.signature：舊專案名的預設值「{render.pop('signature')}」移除，改用目前預設")
        if not render:
            data.pop("render")
    return data, notes


STORES: dict[str, Store] = {
    "config": Store("config", CONFIG_VERSION, _cfg_version, lambda: _read_json(_cfg_file()), _cfg_save,
                    lambda: [_cfg_file()]),
    # the whole library folder is backed up: v2->v3 moves song files, not just the index
    "library": Store("library", LIBRARY_SCHEMA, _lib_version, _lib_load, _lib_save, lambda: [_lib_dir()]),
}

MIGRATIONS: list[Migration] = [
    Migration("config", 1, 2, "舊專案名的預設簽名改回目前預設；加上 config_version", config_v1_to_v2),
    Migration("library", 1, 2, "曲庫索引：每首加指紋 sha、人工檢查標記統一格式、補進漏掉的 .mst；加上 schema", library_v1_to_v2),
    Migration("library", 2, 3, "曲庫改成每首一個資料夾（manifest.json、content.mst、layouts.json、images/）", library_v2_to_v3),
]


# ----------------------------------------------------------------------------- backup / log

def _cache() -> Path:
    return config.path("cache")


def _new_backup_dir(stamp: str) -> Path:
    p = _cache() / "backups" / stamp
    n = 2
    while p.exists():
        p = _cache() / "backups" / f"{stamp}-{n}"
        n += 1
    return p


def _backup(paths: list[Path], dest: Path) -> list[tuple[Path, Path | None]]:
    """Copy each path into dest; -> [(original, copy or None when it did not exist)]."""
    dest.mkdir(parents=True, exist_ok=True)
    out: list[tuple[Path, Path | None]] = []
    for i, p in enumerate(paths):
        if p.is_dir():
            c = dest / f"{i:02d}-{p.name}"
            shutil.copytree(p, c)
            out.append((p, c))
        elif p.is_file():
            c = dest / f"{i:02d}-{p.name}"
            shutil.copy2(p, c)
            out.append((p, c))
        else:
            out.append((p, None))
    (dest / "manifest.json").write_text(json.dumps([{"original": str(o), "copy": str(c) if c else None} for o, c in out],
                                                   ensure_ascii=False, indent=1), encoding="utf-8")
    return out


def _restore(saved: list[tuple[Path, Path | None]]) -> None:
    for orig, copy in saved:
        if orig.is_dir():
            shutil.rmtree(orig)
        elif orig.exists():
            orig.unlink()
        if copy is None:
            continue
        if copy.is_dir():
            shutil.copytree(copy, orig)
        else:
            orig.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(copy, orig)


def _prune_backups() -> None:
    keep = int(config.get().get("migrate", {}).get("keep_backups", 10) or 0)
    root = _cache() / "backups"
    if keep <= 0 or not root.is_dir():
        return
    dirs = sorted(p for p in root.iterdir() if p.is_dir() and p.name[:8].isdigit() and "T" in p.name)
    for p in dirs[:-keep]:
        shutil.rmtree(p, ignore_errors=True)


def _log(lines: list[str]) -> None:
    if not lines:
        return
    try:
        p = _cache() / "migrations.log"
        p.parent.mkdir(parents=True, exist_ok=True)
        with p.open("a", encoding="utf-8") as fh:
            for ln in lines:
                fh.write(time.strftime("%Y-%m-%d %H:%M:%S ", time.gmtime()) + ln + "\n")
    except OSError:
        pass


# ----------------------------------------------------------------------------- library relocation

def legacy_library_dir() -> Path:
    """Where the library lived before 0.3.0 (inside the program folder)."""
    return config.ROOT / config.LEGACY_LIBRARY


def _has_songs(d: Path) -> bool:
    if not d.is_dir():
        return False
    if any(d.glob("*.mst")):
        return True
    idx = d / config.get().get("library", {}).get("index_file", "index.json")
    try:
        data = _read_json(idx) if idx.is_file() else {}
        return bool(isinstance(data, dict) and data.get("songs"))
    except (OSError, ValueError):
        return False


def _all_files(d: Path) -> list[str]:
    return sorted(str(p.relative_to(d)).replace("\\", "/") for p in d.rglob("*") if p.is_file())


def _moved_text(new: Path) -> str:
    return (f"MuSheefacT 的曲庫已經搬到：\n  {new}\n\n"
            "這個資料夾（程式資料夾裡的 data/library）不再使用；更新程式時不會再動到你的歌。\n"
            "要改位置，在 config.local.json 設定 paths.library。\n\n"
            f"The MuSheefacT library has moved to:\n  {new}\n\n"
            "This folder (data/library inside the program folder) is no longer used, so updating the program can\n"
            "never touch your songs. To use another location set paths.library in config.local.json.\n")


def relocate_library(dry_run: bool = False, stamp: str | None = None) -> dict[str, Any]:
    """Move songs from the old in-program ``data/library/`` to the default library folder (Documents).

    Only when ``paths.library`` is the shipped default, the new folder has no songs, and the old one has some.
    Copy -> verify (same files, every index entry present) -> back up the old folder -> remove the originals ->
    leave ``MOVED.txt``. Both have songs -> nothing moves; a ``conflict`` notice asks the user to choose.
    """
    old, new = legacy_library_dir(), config.path("library")
    res: dict[str, Any] = {"old": str(old), "new": str(new), "action": "none"}
    if not config.library_is_default():
        res["action"] = "custom"  # the user chose a location: never move anything
        return res
    try:
        if old.resolve() == new.resolve():
            return res
    except OSError:
        pass
    if not _has_songs(old):
        return res
    if _has_songs(new):
        res["action"] = "conflict"
        res["message"] = (f"兩個地方都有曲庫：舊的 {old}，新的 {new}。沒有自動合併或搬移任何東西。"
                          f"請自己選：把需要的歌從舊資料夾搬到新資料夾後刪掉舊的歌，"
                          f"或在 config.local.json 設定 paths.library 指向你要用的資料夾。")
        return res
    files = _all_files(old)
    res["files"] = len(files)
    if dry_run:
        res["action"] = "would-move"
        return res
    stamp = stamp or time.strftime(_TS_FMT, time.gmtime())
    new.parent.mkdir(parents=True, exist_ok=True)
    staging = new.parent / f".library-moving-{stamp}"
    if staging.exists():
        shutil.rmtree(staging)
    shutil.copytree(old, staging)
    # verify the copy before anything is removed
    if _all_files(staging) != files:
        shutil.rmtree(staging, ignore_errors=True)
        raise RuntimeError("複製後檔案數不符，已取消搬移（舊曲庫沒有動）")
    idx_name = config.get().get("library", {}).get("index_file", "index.json")
    if (staging / idx_name).is_file():
        try:
            idx = _read_json(staging / idx_name)
            missing = [sid for sid, e in (idx.get("songs") or {}).items()
                       if isinstance(e, dict) and (old / e.get("file", f"{sid}.mst")).is_file()
                       and not (staging / e.get("file", f"{sid}.mst")).is_file()]
        except (OSError, ValueError):
            missing = []
        if missing:
            shutil.rmtree(staging, ignore_errors=True)
            raise RuntimeError(f"複製後缺少 {missing}，已取消搬移（舊曲庫沒有動）")
    bdir = _new_backup_dir(stamp) / "library-legacy"
    shutil.copytree(old, bdir)
    res["backup"] = str(bdir)
    if new.exists():  # an empty leftover folder (maybe an empty index.json): keep it in the backup too
        shutil.copytree(new, bdir.parent / "library-new-before", dirs_exist_ok=True)
        shutil.rmtree(new)
    staging.replace(new)
    for p in list(old.iterdir()):
        if p.is_dir():
            shutil.rmtree(p)
        else:
            p.unlink()
    (old / MOVED_NOTE).write_text(_moved_text(new), encoding="utf-8")
    res["action"] = "moved"
    return res


# ----------------------------------------------------------------------------- runner

def pending(store: str) -> list[Migration]:
    st = STORES[store]
    v = st.version()
    if v is None:
        return []
    out: list[Migration] = []
    for m in MIGRATIONS:
        if m.store == store and m.from_version == v and v < st.target:
            out.append(m)
            v = m.to_version
    return out


def run_pending(store: str | None = None, *, dry_run: bool = False, relocate: bool = True) -> dict[str, Any]:
    """Apply pending migrations (all stores, or one); -> report dict. Never leaves a store half-migrated."""
    global _DRY_RUN
    rep = Report(dry_run=dry_run)
    stamp = time.strftime(_TS_FMT, time.gmtime())
    log: list[str] = []
    if relocate and store in (None, "library"):
        try:
            rel = relocate_library(dry_run, stamp)
        except Exception as exc:  # noqa: BLE001
            rel = {"action": "error", "error": f"{type(exc).__name__}: {exc}"}
            rep.errors.append({"store": "library-location", "error": rel["error"]})
        rep.relocation = rel
        if rel.get("action") == "moved":
            log.append(f"library moved {rel['old']} -> {rel['new']} ({rel.get('files')} files, backup {rel.get('backup')})")
            rep.notices.append({"id": f"library-moved-{stamp}", "level": "info",
                                "message": f"曲庫已搬到 {rel['new']}（原本在程式資料夾的 data/library）。"})
        elif rel.get("action") == "conflict":
            log.append("library location conflict: " + rel["message"])
            rep.notices.append({"id": "library-conflict", "level": "warn", "message": rel["message"]})
    backup_root: Path | None = None
    for name in ([store] if store else list(STORES)):
        st = STORES[name]
        steps = pending(name)
        if not steps:
            continue
        if dry_run:
            state = st.load()
            _DRY_RUN = True
            try:
                for m in steps:
                    state, notes = _apply(m, state)
                    rep.pending.append({"store": name, "from": m.from_version, "to": m.to_version,
                                        "description": m.description, "changes": notes})
            finally:
                _DRY_RUN = False
            continue
        if backup_root is None:
            backup_root = _new_backup_dir(stamp)
        saved = _backup(st.files(), backup_root / name)
        state = st.load()
        done: list[dict[str, Any]] = []
        try:
            for m in steps:
                state, notes = _apply(m, state)
                st.save(state, m.to_version)
                done.append({"store": name, "from": m.from_version, "to": m.to_version,
                             "description": m.description, "changes": notes})
        except Exception as exc:  # noqa: BLE001 - restore, report, keep the app running
            _restore(saved)
            err = f"{type(exc).__name__}: {exc}"
            rep.errors.append({"store": name, "error": err, "restored_from": str(backup_root / name),
                               "trace": traceback.format_exc(limit=3)})
            log.append(f"{name}: FAILED ({err}); restored from {backup_root / name}")
            continue
        rep.ran.extend(done)
        for d in done:
            log.append(f"{name}: v{d['from']} -> v{d['to']} {d['description']} ({len(d['changes'])} changes)")
        if name == "config":
            config.reset(config.current_overrides())  # the running process sees the migrated file
    if backup_root is not None:
        rep.backup = str(backup_root)
    elif rep.relocation and rep.relocation.get("backup"):
        rep.backup = str(Path(rep.relocation["backup"]).parent)
    if not dry_run:
        _log(log)
        _prune_backups()
    return rep.as_dict()


def _apply(m: Migration, state: Any) -> tuple[Any, list[str]]:
    import copy
    out = m.fn(copy.deepcopy(state))
    if isinstance(out, tuple):
        return out[0], list(out[1])
    return out, []


def status() -> dict[str, Any]:
    """Current/target version of every store (for `mst migrate --status` and tests)."""
    return {n: {"version": st.version(), "target": st.target, "pending": [m.description for m in pending(n)]}
            for n, st in STORES.items()}


def format_report(rep: dict[str, Any]) -> str:
    lines: list[str] = []
    rel = rep.get("relocation") or {}
    act = rel.get("action")
    if act == "moved":
        lines.append(f"曲庫已搬移：{rel['old']} → {rel['new']}（{rel.get('files')} 個檔案）")
    elif act == "would-move":
        lines.append(f"會搬移曲庫：{rel['old']} → {rel['new']}（{rel.get('files')} 個檔案）")
    elif act == "conflict":
        lines.append("⚠ " + rel["message"])
    for r in rep.get("ran", []):
        lines.append(f"✓ {r['store']} v{r['from']}→v{r['to']}：{r['description']}")
        lines.extend(f"    - {c}" for c in r["changes"])
    for r in rep.get("pending", []):
        lines.append(f"（試跑）{r['store']} v{r['from']}→v{r['to']}：{r['description']}")
        lines.extend(f"    - {c}" for c in r["changes"])
    for e in rep.get("errors", []):
        lines.append(f"✗ {e['store']}：{e['error']}" + (f"（已從 {e['restored_from']} 還原）" if e.get("restored_from") else ""))
    if rep.get("backup") and not rep.get("dry_run"):
        lines.append(f"備份：{rep['backup']}")
    return "\n".join(lines) or "資料都是最新格式，不需要調整。"
