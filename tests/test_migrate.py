"""The adjuster (mst/migrate.py): old-data fixtures -> migrate -> new shape, backup, idempotent, rollback;
library relocation from the in-program data/library to Documents; `mst upgrade` for v1 .mst files."""
from __future__ import annotations

import json
from pathlib import Path

import pytest
from click.testing import CliRunner

from mst import config, library, migrate
from mst.cli import main

from conftest import example_text

SONG_A = "title: 老歌 A\nkey: C\ntime: 4/4\n\n[Verse]\n| [C] 1 2 3 4 | [G] 5 - - 0 |\nw: 一二三四 五\n"
SONG_B = "title: Old B\nkey: G\n\n[A]\n| [G] 5 5 6 5 | [D] 2 - - 0 |\n"


def write_v1_library(d: Path) -> dict:
    """A library as 0.1.x left it: index.json without schema/sha, odd 'verified' shapes, one song not indexed."""
    d.mkdir(parents=True, exist_ok=True)
    (d / "old-a.mst").write_text(SONG_A, encoding="utf-8")
    (d / "old-b.mst").write_text(SONG_B, encoding="utf-8")
    (d / "orphan.mst").write_text(SONG_B.replace("Old B", "Orphan"), encoding="utf-8")
    (d / "old-a.images").mkdir()
    (d / "old-a.images" / "01-p.png").write_bytes(b"\x89PNG....")
    idx = {"songs": {
        "old-a": {"id": "old-a", "title": "老歌 A", "key": "C", "file": "old-a.mst", "updated": 1700000000,
                  "verified": True, "source_images": ["01-p.png"]},
        "old-b": {"id": "old-b", "title": "Old B", "key": "G", "updated": 1700000100,
                  "verified": {"at": 1700000200000}},
        "gone": {"id": "gone", "title": "x", "file": "gone.mst", "verified": False},
    }}
    (d / "index.json").write_text(json.dumps(idx, ensure_ascii=False), encoding="utf-8")
    return idx


def lib_dir() -> Path:
    return config.path("library")


def read_index() -> dict:
    return json.loads((lib_dir() / "index.json").read_text(encoding="utf-8"))


def tree(d: Path) -> dict:
    return {str(p.relative_to(d)).replace("\\", "/"): p.read_bytes() for p in sorted(d.rglob("*")) if p.is_file()}


# ------------------------------------------------------------------ library v1 -> v2

def test_library_v1_to_v3_shape_backup_and_idempotent():
    write_v1_library(lib_dir())
    original = (lib_dir() / "index.json").read_bytes()
    assert migrate.status()["library"]["version"] == 1
    rep = migrate.run_pending()
    assert rep["ok"] and [(r["store"], r["to"]) for r in rep["ran"]] == [("library", 2), ("library", 3)]
    idx = read_index()
    assert idx["schema"] == library.SCHEMA == 3
    a, b = idx["songs"]["old-a"], idx["songs"]["old-b"]
    assert a["sha"] == library.text_sha(SONG_A) and b["sha"] == library.text_sha(SONG_B)
    assert b["file"] == "old-b/content.mst"
    assert a["verified"] == {"at": 1700000000, "sha": None}            # bool -> dict, needs a re-check
    assert b["verified"] == {"at": 1700000200, "sha": None}            # ms -> s
    assert "gone" not in idx["songs"]                                  # no file anywhere: dropped by v2->v3
    assert "orphan" in idx["songs"] and idx["songs"]["orphan"]["sha"]
    assert a["source_images"] == ["01-p.png"]
    # the API shows the migrated check as stale (text unknown at check time), not as a crash
    assert library.verified_state(a) == {"verified": True, "verifiedAt": 1700000000000, "verifiedStale": True}
    # backup holds the original bytes; the run is logged
    backup = Path(rep["backup"])
    copies = list((backup / "library").rglob("index.json"))
    assert copies and copies[0].read_bytes() == original
    assert (copies[0].parent / "old-a.mst").read_text(encoding="utf-8") == SONG_A   # the whole folder is backed up
    log = (config.path("cache") / "migrations.log").read_text(encoding="utf-8")
    assert "library: v1 -> v2" in log and "library: v2 -> v3" in log
    # second run: nothing to do, nothing rewritten
    before = (lib_dir() / "index.json").read_bytes()
    rep2 = migrate.run_pending()
    assert rep2["ran"] == [] and rep2["backup"] is None and (lib_dir() / "index.json").read_bytes() == before


def test_library_dry_run_changes_nothing():
    write_v1_library(lib_dir())
    before = (lib_dir() / "index.json").read_bytes()
    rep = migrate.run_pending(dry_run=True)
    assert rep["pending"] and rep["pending"][0]["store"] == "library" and rep["pending"][0]["changes"]
    assert (lib_dir() / "index.json").read_bytes() == before
    assert not (config.path("cache") / "backups").exists()


def test_library_rollback_on_injected_failure(monkeypatch):
    """Steps 1 and 2 (files moved into folders) are written to disk, step 3 fails -> the original library is back,
    every file byte for byte, no song folders left."""
    write_v1_library(lib_dir())
    original = tree(lib_dir())

    def explode(idx):
        raise RuntimeError("injected failure")
    monkeypatch.setattr(migrate, "MIGRATIONS", migrate.MIGRATIONS + [migrate.Migration("library", 3, 4, "boom", explode)])
    monkeypatch.setattr(migrate.STORES["library"], "target", 4)
    rep = migrate.run_pending()
    assert not rep["ok"] and rep["errors"][0]["store"] == "library" and "injected failure" in rep["errors"][0]["error"]
    assert rep["ran"] == []
    assert tree(lib_dir()) == original
    assert "FAILED" in (config.path("cache") / "migrations.log").read_text(encoding="utf-8")


def test_fresh_install_has_nothing_to_migrate():
    rep = migrate.run_pending()
    assert rep["ok"] and rep["ran"] == [] and rep["pending"] == [] and rep["backup"] is None
    assert migrate.status()["library"]["version"] is None


def test_new_library_writes_current_schema():
    library.save(SONG_A)
    assert read_index()["schema"] == library.SCHEMA
    assert migrate.pending("library") == []


def test_server_start_runs_migrations():
    from mst.server import create_app
    write_v1_library(lib_dir())
    c = create_app().test_client()
    assert read_index()["schema"] == 3
    rows = c.get("/api/library").get_json()
    rows = rows if isinstance(rows, list) else rows.get("items") or rows.get("songs")
    assert {r["id"] for r in rows} >= {"old-a", "old-b", "orphan"}


# ------------------------------------------------------------------ config.local.json

def test_config_v1_to_v2(tmp_path):
    p = config.LOCAL_FILE
    p.write_text(json.dumps({"render": {"signature": "MuSheefecT ‧ 僅供個人學習使用"}, "ai": {"provider": "echo"}},
                            ensure_ascii=False), encoding="utf-8")
    original = p.read_bytes()
    rep = migrate.run_pending("config")
    assert rep["ok"] and rep["ran"][0]["store"] == "config"
    data = json.loads(p.read_text(encoding="utf-8"))
    assert data == {"ai": {"provider": "echo"}, "config_version": 2}
    assert list((Path(rep["backup"]) / "config").glob("*config.local.json"))[0].read_bytes() == original
    assert migrate.run_pending("config")["ran"] == []


def test_config_custom_signature_kept():
    config.LOCAL_FILE.write_text(json.dumps({"render": {"signature": "我的簽名"}}, ensure_ascii=False), encoding="utf-8")
    migrate.run_pending("config")
    data = json.loads(config.LOCAL_FILE.read_text(encoding="utf-8"))
    assert data["render"]["signature"] == "我的簽名" and data["config_version"] == 2


def test_config_missing_or_broken_is_left_alone():
    assert migrate.run_pending("config")["ran"] == [] and not config.LOCAL_FILE.exists()
    config.LOCAL_FILE.write_text("{not json", encoding="utf-8")
    assert migrate.run_pending("config")["ran"] == []
    assert config.LOCAL_FILE.read_text(encoding="utf-8") == "{not json"
    config.LOCAL_FILE.unlink()  # (the fixture teardown reloads the config)


# ------------------------------------------------------------------ library location (Documents)

def use_default_library():
    over = config.current_overrides()
    over["paths"].pop("library")
    config.reset(over)
    assert config.library_is_default()


def test_default_library_is_in_documents(tmp_path):
    use_default_library()
    assert config.path("library") == tmp_path / "Documents" / "MuSheefacT" / "library"
    assert config.resolve_path("data/library") == config.ROOT / "data" / "library"
    assert config.resolve_path(str(tmp_path / "x")) == tmp_path / "x"


def test_documents_dir_env_and_fallback(monkeypatch, tmp_path):
    assert config.documents_dir() == tmp_path / "Documents"
    monkeypatch.delenv("MST_DOCUMENTS_DIR")
    monkeypatch.setattr(config, "_windows_documents", lambda: None)
    monkeypatch.setattr(config.Path, "home", classmethod(lambda cls: tmp_path / "home"))
    assert config.documents_dir() == tmp_path / "home" / "Documents"


def test_move_from_old_data_library(tmp_path):
    use_default_library()
    old = migrate.legacy_library_dir()
    write_v1_library(old)
    rep = migrate.run_pending()
    new = config.path("library")
    rel = rep["relocation"]
    assert rel["action"] == "moved" and rel["files"] == 5
    assert (new / "old-a" / "content.mst").read_text(encoding="utf-8") == SONG_A
    assert (new / "old-a" / "images" / "01-p.png").is_file()
    assert sorted(p.name for p in old.iterdir()) == [migrate.MOVED_NOTE]
    note = (old / migrate.MOVED_NOTE).read_text(encoding="utf-8")
    assert str(new) in note and "曲庫已經搬到" in note and "has moved" in note
    assert (Path(rel["backup"]) / "old-a.mst").is_file()                 # a backup of the old folder
    assert read_index()["schema"] == 3                                   # then migrated in its new home
    assert any(n["id"].startswith("library-moved") for n in rep["notices"])
    # idempotent: nothing more happens
    rep2 = migrate.run_pending()
    assert rep2["relocation"]["action"] == "none" and rep2["ran"] == []
    assert (new / "old-a" / "content.mst").is_file()


def test_move_into_empty_existing_folder(tmp_path):
    use_default_library()
    library.root()  # the server creates the (empty) folder before migrating
    write_v1_library(migrate.legacy_library_dir())
    assert migrate.run_pending()["relocation"]["action"] == "moved"
    assert (config.path("library") / "old-b" / "content.mst").is_file()


def test_both_locations_have_songs_conflict(tmp_path):
    use_default_library()
    old = migrate.legacy_library_dir()
    write_v1_library(old)
    library.save(SONG_B, "new-song")
    rep = migrate.run_pending()
    assert rep["relocation"]["action"] == "conflict"
    assert (old / "old-a.mst").is_file() and not (old / migrate.MOVED_NOTE).exists()
    assert not (config.path("library") / "old-a.mst").exists()
    assert any(n["id"] == "library-conflict" and n["level"] == "warn" for n in rep["notices"])
    r = CliRunner().invoke(main, ["migrate"])
    assert "兩個地方都有曲庫" in r.output
    from mst.server import create_app
    cfg = create_app().test_client().get("/api/config").get_json()
    assert any(n["id"] == "library-conflict" for n in cfg["notices"])
    assert cfg["library"]["path"] == str(config.path("library")) and cfg["library"]["default"] is True


def test_custom_library_path_never_moves(tmp_path):
    old = migrate.legacy_library_dir()
    write_v1_library(old)
    rep = migrate.run_pending()
    assert rep["relocation"]["action"] == "custom"
    assert (old / "old-a.mst").is_file() and not (old / migrate.MOVED_NOTE).exists()


def test_relocation_dry_run(tmp_path):
    use_default_library()
    write_v1_library(migrate.legacy_library_dir())
    rep = migrate.run_pending(dry_run=True)
    assert rep["relocation"]["action"] == "would-move"
    assert not config.path("library").exists() and (migrate.legacy_library_dir() / "old-a.mst").is_file()


def test_relocation_failed_copy_leaves_old_untouched(monkeypatch, tmp_path):
    use_default_library()
    old = migrate.legacy_library_dir()
    write_v1_library(old)
    real = migrate._all_files
    calls = {"n": 0}

    def flaky(d):
        calls["n"] += 1
        out = real(d)
        return out[:-1] if calls["n"] == 2 else out  # the copy looks one file short
    monkeypatch.setattr(migrate, "_all_files", flaky)
    rep = migrate.run_pending()
    assert rep["relocation"]["action"] == "error" and not rep["ok"]
    assert (old / "old-a.mst").is_file() and not (old / migrate.MOVED_NOTE).exists()
    assert not config.path("library").exists() or not any(config.path("library").glob("*.mst"))


# ------------------------------------------------------------------ CLI

def test_cli_migrate_dry_run_and_status():
    write_v1_library(lib_dir())
    r = CliRunner().invoke(main, ["migrate", "--status"])
    assert r.exit_code == 0 and "library: v1" in r.output and str(lib_dir()) in r.output
    r = CliRunner().invoke(main, ["migrate", "--dry-run"])
    assert r.exit_code == 0 and "試跑" in r.output and "sha" in r.output
    assert "schema" not in json.loads((lib_dir() / "index.json").read_text(encoding="utf-8"))
    r = CliRunner().invoke(main, ["migrate", "--json"])
    d = json.loads(r.output)
    assert d["ok"] and d["ran"][0]["to"] == 2
    r = CliRunner().invoke(main, ["migrate"])
    assert "不需要調整" in r.output


def test_cli_lib_path():
    r = CliRunner().invoke(main, ["lib", "path", "--json"])
    assert json.loads(r.output)["path"] == str(lib_dir())


# ------------------------------------------------------------------ mst upgrade

def test_upgrade_v1_file_in_place(tmp_path):
    src = example_text("little-river-jianpu")
    assert not src.startswith("mst:")
    f = tmp_path / "old.mst"
    f.write_text(src, encoding="utf-8")
    r = CliRunner().invoke(main, ["upgrade", str(f), "--in-place"])
    assert r.exit_code == 0, r.output
    assert f.read_text(encoding="utf-8") == "mst: 2\n" + src
    assert (tmp_path / "old.mst.bak").read_text(encoding="utf-8") == src
    r = CliRunner().invoke(main, ["upgrade", str(f)])
    assert "已經是 v2" in r.output


def test_upgrade_explicit_mst_1_header(tmp_path):
    f = tmp_path / "v1.mst"
    f.write_text("mst: 1\ntitle: X\nkey: C\n\n[A]\n| 1 2 3 4 |\n", encoding="utf-8")
    r = CliRunner().invoke(main, ["upgrade", str(f), "-o", str(tmp_path / "v2.mst")])
    assert r.exit_code == 0 and (tmp_path / "v2.mst").read_text(encoding="utf-8").startswith("mst: 2\ntitle: X")


def test_upgrade_refuses_when_meaning_would_change(tmp_path, monkeypatch):
    from mst import parser
    f = tmp_path / "old.mst"
    f.write_text(SONG_A, encoding="utf-8")
    real = parser.parse

    def v2_reads_differently(text):
        s = real(text)
        if s["format"] == 2:
            s["sections"] = s["sections"][:0]
        return s
    monkeypatch.setattr(parser, "parse", v2_reads_differently)
    r = CliRunner().invoke(main, ["upgrade", str(f), "-i"])
    assert r.exit_code == 1 and "無法安全升級" in r.output and "sections" in r.output
    assert f.read_text(encoding="utf-8") == SONG_A and not (tmp_path / "old.mst.bak").exists()


@pytest.mark.parametrize("name", ["morning-path-staff", "vineyard-guitar", "counting-stars"])
def test_upgrade_keeps_every_fixture(name, tmp_path):
    from mst.cli.maint_cmd import upgrade_text
    out, problems = upgrade_text(example_text(name))
    assert problems == [] and out.startswith("mst: 2\n")
    out, problems = upgrade_text(example_text(name), normalize=True)
    assert problems == []


# ------------------------------------------------------------------ old standalone exports

OLD_EXPORT = """<!DOCTYPE html><html><head>
<meta name="mustisheet-standalone" content="1">
<script id="mst-embedded" type="text/plain">
title: 舊匯出
key: C

[A]
| 1 2 3 4 |
</script>
</head><body></body></html>"""


def test_app_still_recognises_old_export_markers():
    """Every standalone marker ever written is still accepted by app.js, and the embedded song still parses."""
    app_js = (config.ROOT / "static" / "js" / "app.js").read_text(encoding="utf-8")
    for name in ("musheefact-standalone", "musheetfact-standalone", "musheefect-standalone", "mustisheet-standalone"):
        assert f'meta[name="{name}"]' in app_js
    import re
    from mst.parser import parse
    body = re.search(r'id="mst-embedded" type="text/plain">\n([\s\S]*?)</script>', OLD_EXPORT).group(1)
    song = parse(body)
    assert song["meta"]["title"] == "舊匯出" and not song["warnings"]


# ------------------------------------------------------------------ library v2 -> v3 (one folder per song)

PNG = b"\x89PNG\r\n\x1a\n" + b"\0" * 16
JPG = b"\xff\xd8\xff\xe0" + b"\1" * 16


def write_v2_library(d: Path) -> dict:
    """A library as 0.2.x left it: flat <id>.mst + <id>.images/, index schema 2 with sha / verified / source_images."""
    d.mkdir(parents=True, exist_ok=True)
    crlf = SONG_A.replace("\n", "\r\n")                      # a Windows-edited file: bytes must survive as they are
    (d / "song-a.mst").write_bytes(crlf.encode("utf-8"))
    (d / "song-b.mst").write_text(SONG_B, encoding="utf-8", newline="")
    (d / "song-a.images").mkdir()
    (d / "song-a.images" / "01-page1.png").write_bytes(PNG)
    (d / "song-a.images" / "02-page2.jpg").write_bytes(JPG)
    (d / "song-a.images" / "03-extra.png").write_bytes(PNG + b"x")   # on disk, not listed: kept (appended)
    (d / "song-a.images" / "Thumbs.db").write_bytes(b"junk")         # not an image: left in the backup only
    sha_a = library.text_sha(SONG_A)                                  # the old library read with universal newlines
    idx = {"schema": 2, "songs": {
        "song-a": {"id": "song-a", "title": "老歌 A", "key": "C", "file": "song-a.mst", "updated": 1700000000,
                   "sha": sha_a, "source_images": ["02-page2.jpg", "01-page1.png", "99-missing.png"],
                   "verified": {"at": 1700000100, "sha": sha_a, "note": "ok"}, "custom": "kept"},
        "song-b": {"id": "song-b", "title": "Old B", "key": "G", "file": "song-b.mst", "updated": 1700000200,
                   "sha": library.text_sha(SONG_B)},
        "gone": {"id": "gone", "title": "x", "file": "gone.mst", "updated": 1},
    }}
    (d / "index.json").write_text(json.dumps(idx, ensure_ascii=False), encoding="utf-8")
    return idx


def test_library_v2_to_v3_folders():
    d = lib_dir()
    write_v2_library(d)
    raw_a = (d / "song-a.mst").read_bytes()
    assert migrate.status()["library"] == {"version": 2, "target": 3, "pending": [migrate.MIGRATIONS[-1].description]}
    rep = migrate.run_pending()
    assert rep["ok"] and [r["to"] for r in rep["ran"]] == [3], rep
    # old files are gone, one folder per song
    assert sorted(p.name for p in d.iterdir()) == ["index.json", "song-a", "song-b"]
    a = d / "song-a"
    assert (a / "content.mst").read_bytes() == raw_a                                 # byte for byte (CRLF kept)
    assert sorted(p.name for p in (a / "images").iterdir()) == ["01-page1.png", "02-page2.jpg", "03-extra.png"]
    assert json.loads((a / "layouts.json").read_text(encoding="utf-8")) == {"version": 1, "layouts": []}
    m = json.loads((a / "manifest.json").read_text(encoding="utf-8"))
    from mst import songpkg
    assert m["format"] == "musheefact-song" and m["version"] == 1 and m["id"] == "song-a"
    assert m["images"] == ["02-page2.jpg", "01-page1.png", "03-extra.png"]           # listed order, then unlisted
    assert m["verified"] == {"at": 1700000100, "sha": library.text_sha(SONG_A), "note": "ok"}
    assert m["created"] == 1700000000 and m["updated"] == 1700000000 and m["active_layout"] is None
    assert m["files"]["content.mst"] == songpkg.sha256(raw_a)
    assert m["files"]["images/02-page2.jpg"] == songpkg.sha256(JPG)
    idx = read_index()
    assert idx["schema"] == 3 and set(idx["songs"]) == {"song-a", "song-b"}
    ea = idx["songs"]["song-a"]
    assert ea["file"] == "song-a/content.mst" and ea["custom"] == "kept" and ea["layouts"] == []
    assert library.verified_state(ea) == {"verified": True, "verifiedAt": 1700000100000, "verifiedStale": False}
    # the library works on the result: text, images, verify, list
    g = library.get("song-a")
    assert g["text"] == SONG_A and g["meta"]["source_images"] == m["images"]
    assert library.image_path("song-a", "01-page1.png").read_bytes() == PNG
    assert {e["id"] for e in library.list_songs()} == {"song-a", "song-b"}
    # backup holds the whole old library
    bk = next(Path(rep["backup"]).rglob("song-a.images"))
    assert (bk / "Thumbs.db").is_file() and (bk.parent / "song-a.mst").read_bytes() == raw_a
    # idempotent
    before = tree(d)
    assert migrate.run_pending()["ran"] == [] and tree(d) == before


def test_library_v2_to_v3_dry_run_touches_nothing():
    write_v2_library(lib_dir())
    before = tree(lib_dir())
    rep = migrate.run_pending(dry_run=True)
    changes = rep["pending"][0]["changes"]
    assert any("song-a: 轉成資料夾（3 張原稿圖片、人工檢查標記）" in c for c in changes), changes
    assert tree(lib_dir()) == before


def test_library_v2_to_v3_resumes_interrupted_run():
    """A song already copied into its folder (crash before the old files were removed) is just cleaned up."""
    d = lib_dir()
    write_v2_library(d)
    from mst import songpkg
    raw = (d / "song-b.mst").read_bytes()
    lay = songpkg.dump_json(songpkg.empty_layouts())
    m = songpkg.build_manifest({}, sid="song-b", content=raw, layouts_bytes=lay, images=[])
    songpkg.write_folder(d / "song-b", {"content": raw, "layouts_bytes": lay, "images": [], "manifest": m})
    (d / ".song-a.migrating").mkdir()                       # a stale staging folder is replaced
    rep = migrate.run_pending()
    assert rep["ok"], rep
    assert not (d / "song-b.mst").exists() and (d / "song-b" / "content.mst").read_bytes() == raw
    assert sorted(p.name for p in d.iterdir()) == ["index.json", "song-a", "song-b"]


def test_library_v2_to_v3_conflicting_folder_rolls_back():
    d = lib_dir()
    write_v2_library(d)
    (d / "song-b").mkdir()
    (d / "song-b" / "notes.txt").write_text("mine", encoding="utf-8")
    before = tree(d)
    rep = migrate.run_pending()
    assert not rep["ok"] and "song-b" in rep["errors"][0]["error"]
    assert tree(d) == before                                # song-a (converted first) was rolled back too


def test_library_auto_migrates_on_first_use():
    """The CLI / library API used without the server first: the adjuster runs before reading."""
    write_v2_library(lib_dir())
    rows = library.list_songs()
    assert {r["id"] for r in rows} == {"song-a", "song-b"} and read_index()["schema"] == 3
    assert (lib_dir() / "song-a" / "manifest.json").is_file()
