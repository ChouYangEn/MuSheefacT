"""Song package .mstz (MST-SPEC §14): format round-trip, hostile packages, library folders, layouts, import/export
through the library, the API and the CLI."""
from __future__ import annotations

import io
import json
import zipfile

import pytest
from click.testing import CliRunner

from mst import config, songpkg as P
from mst import library as L
from mst.cli import main

SONG = "title: 測試歌\nkey: D\ntime: 4/4\n\n[A]\n| [D] 1 2 3 4 | [A] 5 - - 0 |\nw: 一二三四 五\n| [G] 1 1 1 1 | [D] 1 - - 0 |\n"
PNG = b"\x89PNG\r\n\x1a\n" + b"\0" * 32
JPG = b"\xff\xd8\xff\xe0" + b"\2" * 32
LAYOUT = {"name": "一頁版", "density": 0.72, "fit": {"pages": 1}, "breaks": [3, 1], "page_breaks": [],
          "spacing": {"system_gap": 6}, "future_knob": "kept"}


@pytest.fixture
def song():
    e = L.save(SONG, "test-song", images=[("page1.png", PNG), ("page2.jpg", JPG)])
    L.set_verified("test-song", True, "checked")
    L.set_layouts("test-song", {"version": 1, "layouts": [LAYOUT]}, "一頁版")
    return e


def zip_bytes(entries: list[tuple[str, bytes]], **kw) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for name, data in entries:
            zf.writestr(name, data, **kw)
    return buf.getvalue()


def entries_of(pkg: bytes) -> list[tuple[str, bytes]]:
    with zipfile.ZipFile(io.BytesIO(pkg)) as zf:
        return [(n, zf.read(n)) for n in zf.namelist()]


# ------------------------------------------------------------------ library folders

def test_library_folder_layout(song):
    d = L.root() / "test-song"
    assert sorted(p.name for p in d.iterdir()) == ["content.mst", "images", "layouts.json", "manifest.json"]
    assert (d / "content.mst").read_text(encoding="utf-8") == SONG
    m = json.loads((d / "manifest.json").read_text(encoding="utf-8"))
    assert m["format"] == "musheefact-song" and m["version"] == 1 and m["id"] == "test-song"
    assert m["title"] == "測試歌" and m["key"] == "D" and m["active_layout"] == "一頁版"
    assert m["images"] == ["01-page1.png", "02-page2.jpg"]
    assert m["verified"]["sha"] == L.text_sha(SONG) and m["verified"]["note"] == "checked"
    assert m["files"]["content.mst"] == P.sha256(SONG.encode())
    assert m["files"]["images/02-page2.jpg"] == P.sha256(JPG)
    assert m["files"]["layouts.json"] == P.sha256((d / "layouts.json").read_bytes())
    e = L.load_index()["songs"]["test-song"]
    assert L.load_index()["schema"] == L.SCHEMA == 3
    assert e["file"] == "test-song/content.mst" and e["layouts"] == ["一頁版"] and e["active_layout"] == "一頁版"
    assert L.verified_state(e)["verified"] and not L.verified_state(e)["verifiedStale"]


def test_save_keeps_layouts_active_and_verified(song):
    created = json.loads((L.root() / "test-song" / "manifest.json").read_text(encoding="utf-8"))["created"]
    e = L.save(SONG.replace("一二三四", "一二三四啊"), "test-song")
    assert e["layouts"] == ["一頁版"] and e["active_layout"] == "一頁版"
    assert L.verified_state(e)["verifiedStale"]                       # content changed after the check
    assert e["source_images"] == ["01-page1.png", "02-page2.jpg"]      # images untouched
    m = json.loads((L.root() / "test-song" / "manifest.json").read_text(encoding="utf-8"))
    assert m["created"] == created
    lay = L.get_layouts("test-song")
    assert lay["layouts"][0]["based_on_sha"] == P.sha256(SONG.encode())   # stamped when made, not on later saves
    assert lay["layouts"][0]["based_on_sha"] != m["files"]["content.mst"]  # -> the UI can tell it may be stale


def test_layouts_validation_and_normalisation(song):
    lay = L.get_layouts("test-song")
    it = lay["layouts"][0]
    assert it["breaks"] == [1, 3] and it["future_knob"] == "kept" and lay["active_layout"] == "一頁版"
    bad = [
        {"version": 1, "layouts": [{"name": ""}]},
        {"version": 1, "layouts": [{"name": "a"}, {"name": " a "}]},
        {"version": 1, "layouts": [{"name": "a", "density": 9}]},
        {"version": 1, "layouts": [{"name": "a", "density": True}]},
        {"version": 1, "layouts": [{"name": "a", "fit": {"pages": 0}}]},
        {"version": 1, "layouts": [{"name": "a", "breaks": [0]}]},
        {"version": 1, "layouts": [{"name": "a", "breaks": "1,2"}]},
        {"version": 1, "layouts": [{"name": "a", "spacing": {"x": "big"}}]},
        {"version": 1, "layouts": [{"name": "a", "based_on_sha": "abc"}]},
        {"version": 2, "layouts": []},
        {"layouts": []},
        [],
    ]
    for b in bad:
        with pytest.raises(ValueError):
            L.set_layouts("test-song", b)
    with pytest.raises(ValueError):
        L.set_layouts("test-song", {"version": 1, "layouts": []}, "nope")
    # removing the active layout clears active_layout; content is never touched
    before = (L.root() / "test-song" / "content.mst").read_bytes()
    r = L.set_layouts("test-song", {"version": 1, "layouts": []})
    assert r == {"version": 1, "layouts": [], "active_layout": None}
    assert (L.root() / "test-song" / "content.mst").read_bytes() == before
    assert L.set_layouts("nope", {"version": 1, "layouts": []}) is None


def test_delete_removes_folder(song):
    assert L.delete("test-song") and not (L.root() / "test-song").exists()
    assert "test-song" not in L.load_index()["songs"]


def test_index_rebuilt_from_folders(song):
    (L.root() / "index.json").unlink()
    rows = L.list_songs()
    assert [r["id"] for r in rows] == ["test-song"] and rows[0]["source_images"] == ["01-page1.png", "02-page2.jpg"]
    assert rows[0]["verified"]["note"] == "checked"


# ------------------------------------------------------------------ the package format

def test_pack_unpack_round_trip(song):
    pkg, m = L.export_package("test-song")
    names = [n for n, _ in entries_of(pkg)]
    assert names == ["manifest.json", "content.mst", "layouts.json", "images/01-page1.png", "images/02-page2.jpg"]
    with zipfile.ZipFile(io.BytesIO(pkg)) as zf:
        assert zf.getinfo("content.mst").compress_type == zipfile.ZIP_DEFLATED
        assert zf.getinfo("manifest.json").compress_type == zipfile.ZIP_DEFLATED
    assert pkg[:4] == b"PK\x03\x04" and "一二三四".encode() not in pkg and b"title:" not in pkg   # not readable in Notepad
    parts = P.read_package(pkg)
    d = L.root() / "test-song"
    assert parts["content"] == (d / "content.mst").read_bytes()
    assert P.sha256(parts["content"]) == m["files"]["content.mst"]
    assert parts["images"] == [("01-page1.png", PNG), ("02-page2.jpg", JPG)]
    assert parts["layouts"]["layouts"][0]["name"] == "一頁版"
    assert parts["manifest"]["verified"]["note"] == "checked" and parts["manifest"]["active_layout"] == "一頁版"
    # deterministic: packing the same data twice gives the same bytes; re-packing a read package too
    assert L.export_package("test-song")[0] == pkg
    assert P.pack(parts) == pkg
    # unpack to a folder and pack that folder again: identical
    out = L.root().parent / "unpacked"
    P.write_folder(out, parts)
    assert (out / "content.mst").read_bytes() == parts["content"]
    assert P.pack(P.read_folder(out)) == pkg


def _repack(pkg: bytes, change) -> bytes:
    ents = dict(entries_of(pkg))
    change(ents)
    return zip_bytes(list(ents.items()))


@pytest.mark.parametrize("name", ["../evil.mst", "images/../../evil.png", "/abs.mst", "C:/x.mst", "images/a\\..\\b.png",
                                  "images//x.png", "a/./b", "bad\x01name"])
def test_hostile_paths_rejected(song, name):
    pkg = L.export_package("test-song")[0]
    hostile = _repack(pkg, lambda e: e.__setitem__(name, b"x"))
    with pytest.raises(P.PackageError, match="不安全的路徑"):
        P.read_package(hostile)


def test_bad_packages_rejected_with_clear_errors(song):
    pkg = L.export_package("test-song")[0]
    man = json.loads(dict(entries_of(pkg))["manifest.json"])

    def with_manifest(**kw):
        return _repack(pkg, lambda e: e.__setitem__("manifest.json", json.dumps({**man, **kw}).encode()))
    cases = [
        (b"not a zip at all", "不是 ZIP"),
        (_repack(pkg, lambda e: e.pop("manifest.json")), "缺 manifest.json"),
        (_repack(pkg, lambda e: e.__setitem__("manifest.json", b"{nope")), "不是合法的 JSON"),
        (with_manifest(format="other"), "format"),
        (with_manifest(version=2), "較新版本"),
        (with_manifest(version="1"), "version"),
        (with_manifest(files={"content.mst": "zz"}), "files"),
        (_repack(pkg, lambda e: e.__setitem__("content.mst", b"title: changed\n")), "sha256"),
        (_repack(pkg, lambda e: e.__setitem__("images/09-extra.png", PNG)), "沒有列在"),
        (_repack(pkg, lambda e: e.pop("images/01-page1.png")), "列了但歌曲包裡沒有"),
        (_repack(pkg, lambda e: e.pop("content.mst")), "缺 content.mst"),
    ]
    for data, msg in cases:
        with pytest.raises(P.PackageError, match=msg):
            P.read_package(data)


def test_bad_content_image_layouts_rejected():
    def build(content=SONG.encode(), images=(), layouts=None):
        lay = P.dump_json(layouts if layouts is not None else P.empty_layouts())
        m = P.build_manifest({}, sid="x", content=content, layouts_bytes=lay, images=list(images))
        return P.pack({"manifest": m, "content": content, "layouts_bytes": lay, "images": list(images)})
    with pytest.raises(P.PackageError, match="UTF-8"):
        P.read_package(build(content=b"\xff\xfe bad"))
    with pytest.raises(P.PackageError, match="不是支援的圖片"):
        P.read_package(build(images=[("01-x.png", b"MZ not an image")]))
    with pytest.raises(P.PackageError, match="layouts.json"):
        P.read_package(build(layouts={"version": 1, "layouts": [{"name": "a", "density": 99}]}))
    ok = P.read_package(build())
    assert ok["text"] == SONG and ok["images"] == [] and ok["ignored"] == []


def test_encrypted_and_unknown_compression_rejected(song):
    pkg = bytearray(L.export_package("test-song")[0])
    # set the "encrypted" flag bit in every local and central header
    enc = bytes(pkg)
    for sig, off in ((b"PK\x03\x04", 6), (b"PK\x01\x02", 8)):
        i = enc.find(sig)
        while i >= 0:
            pkg[i + off] |= 0x1
            i = enc.find(sig, i + 4)
    with pytest.raises(P.PackageError, match="加密"):
        P.read_package(bytes(pkg))
    bz = io.BytesIO()
    with zipfile.ZipFile(bz, "w", zipfile.ZIP_BZIP2) as zf:
        zf.writestr("manifest.json", "{}")
    with pytest.raises(P.PackageError, match="壓縮法"):
        P.read_package(bz.getvalue())


def test_limits_zip_bomb_and_counts(song):
    config.reset({**config.current_overrides(), "library": {"package": {"max_unpacked_mb": 0.01, "max_files": 5}}})
    bomb = zip_bytes([("manifest.json", b"{}"), ("content.mst", b"a" * 200_000)])   # compresses to a few hundred bytes
    assert len(bomb) < 5000
    with pytest.raises(P.PackageError, match="解開後太大"):
        P.read_package(bomb)
    many = zip_bytes([(f"x{i}.txt", b"") for i in range(6)])
    with pytest.raises(P.PackageError, match="條目太多"):
        P.read_package(many)
    config.reset({**config.current_overrides(), "library": {"package": {"max_mb": 0.0001}}})
    with pytest.raises(P.PackageError, match="太大"):
        P.read_package(b"PK\x03\x04" + b"\0" * 1000)


def test_unknown_safe_entries_ignored(song):
    pkg = L.export_package("test-song")[0]
    extra = _repack(pkg, lambda e: e.__setitem__("thumbnails/cover.png", PNG))
    parts = P.read_package(extra)
    assert parts["ignored"] == ["thumbnails/cover.png"]


# ------------------------------------------------------------------ import into the library

def test_import_package_duplicate_id_gets_new_id(song):
    pkg = L.export_package("test-song")[0]
    e, info = L.import_file(pkg, "x.mstz")
    assert e["id"] == "test-song-2" and info == {"kind": "mstz", "requested_id": "test-song", "ignored": []}
    d2 = L.root() / "test-song-2"
    assert (d2 / "content.mst").read_bytes() == (L.root() / "test-song" / "content.mst").read_bytes()
    m2 = json.loads((d2 / "manifest.json").read_text(encoding="utf-8"))
    assert m2["id"] == "test-song-2" and m2["verified"]["note"] == "checked" and m2["active_layout"] == "一頁版"
    assert e["source_images"] == ["01-page1.png", "02-page2.jpg"] and e["layouts"] == ["一頁版"]
    assert L.image_path("test-song-2", "02-page2.jpg").read_bytes() == JPG
    assert not any(p.name.startswith(".") for p in L.root().iterdir())   # no staging left behind
    # into an empty library it keeps its id
    L.delete("test-song")
    L.delete("test-song-2")
    e3, _ = L.import_file(pkg)
    assert e3["id"] == "test-song"


def test_import_plain_mst_and_garbage():
    e, info = L.import_file(("\ufeff" + SONG).encode("utf-8"), "a.mst")
    assert info["kind"] == "mst" and e["title"] == "測試歌" and e.get("source_images") is None
    assert L.get(e["id"])["layouts"] == {"version": 1, "layouts": []}
    with pytest.raises(ValueError, match="不是 .mst"):
        L.import_file(b"\xff\xfe\x00garbage", "a.mst")
    with pytest.raises(P.PackageError):
        L.import_file(b"PK\x03\x04 truncated", "a.mstz")


# ------------------------------------------------------------------ API

@pytest.fixture
def client():
    from mst.server import create_app
    return create_app().test_client()


def test_api_export_import_layouts(client, song):
    r = client.get("/api/library/test-song/export.mstz")
    assert r.status_code == 200 and r.mimetype == "application/zip" and r.data[:2] == b"PK"
    cd = r.headers["Content-Disposition"]
    assert 'filename="test-song.mstz"' in cd and "filename*=UTF-8''%E6%B8%AC" in cd   # id fallback + UTF-8 title
    assert P.read_package(r.data)["text"] == SONG
    assert client.get("/api/library/nope/export.mstz").status_code == 404
    up = client.post("/api/library/import", data={"file": (io.BytesIO(r.data), "song.mstz")},
                     content_type="multipart/form-data")
    j = up.get_json()
    assert up.status_code == 200 and j["id"] == "test-song-2" and j["imported"] == "mstz" and j["text"] == SONG
    assert j["verified"] and j["source_image_urls"][0].startswith("/api/library/test-song-2/images/")
    assert j["layout_presets"]["layouts"][0]["name"] == "一頁版"
    up = client.post("/api/library/import", data={"file": (io.BytesIO(SONG.encode()), "x.mst")},
                     content_type="multipart/form-data")
    assert up.status_code == 200 and up.get_json()["imported"] == "mst" and up.get_json()["layouts"] == []
    bad = client.post("/api/library/import", data={"file": (io.BytesIO(r.data[:-30]), "x.mstz")},
                      content_type="multipart/form-data")
    assert bad.status_code == 400 and bad.get_json()["detail"]
    evil = zip_bytes([("../../evil.txt", b"x")])
    bad = client.post("/api/library/import", data={"file": (io.BytesIO(evil), "x.mstz")}, content_type="multipart/form-data")
    assert bad.status_code == 400 and "不安全" in bad.get_json()["detail"]
    assert client.post("/api/library/import").status_code == 400
    # layouts API
    g = client.get("/api/library/test-song/layouts").get_json()
    assert g["active_layout"] == "一頁版" and g["layouts"][0]["breaks"] == [1, 3]
    p = client.put("/api/library/test-song/layouts", json={"version": 1, "layouts": [{"name": "大字版", "density": 0.95}],
                                                           "active_layout": "大字版"})
    assert p.status_code == 200 and p.get_json()["active_layout"] == "大字版"
    assert client.put("/api/library/test-song/layouts", json={"version": 1, "layouts": [{"name": ""}]}).status_code == 400
    assert client.get("/api/library/nope/layouts").status_code == 404
    lst = client.get("/api/library").get_json()["items"]
    assert next(x for x in lst if x["id"] == "test-song")["layouts"] == ["大字版"]


def test_api_library_get_and_image_after_save(client, song):
    j = client.get("/api/library/test-song").get_json()
    assert j["text"] == SONG and j["source_images"] == ["01-page1.png", "02-page2.jpg"] and j["layouts"] == ["一頁版"]
    assert client.get(j["source_image_urls"][1]).data == JPG


# ------------------------------------------------------------------ CLI

def test_cli_pack_unpack_import_export(song, tmp_path):
    run = CliRunner().invoke
    out = tmp_path / "s.mstz"
    r = run(main, ["lib", "export", "test-song", "-o", str(out), "--json"])
    assert r.exit_code == 0, r.output
    assert json.loads(r.output)["images"] == 2 and out.read_bytes()[:2] == b"PK"
    r = run(main, ["pack", "test-song", "-o", str(tmp_path / "p.mstz")])
    assert r.exit_code == 0 and (tmp_path / "p.mstz").read_bytes() == out.read_bytes()
    r = run(main, ["unpack", str(out), "--json"])
    assert r.exit_code == 0, r.output
    folder = tmp_path / "s"
    assert json.loads(r.output)["folder"] == str(folder)
    assert (folder / "content.mst").read_text(encoding="utf-8") == SONG and (folder / "images" / "01-page1.png").is_file()
    assert run(main, ["unpack", str(out)]).exit_code == 1                       # exists, not empty
    assert run(main, ["unpack", str(out), "--force"]).exit_code == 0
    r = run(main, ["pack", str(folder), "-o", str(tmp_path / "f.mstz")])
    assert r.exit_code == 0 and (tmp_path / "f.mstz").read_bytes() == out.read_bytes()   # folder round-trip
    r = run(main, ["lib", "import", str(out), "--json"])
    assert r.exit_code == 0 and json.loads(r.output)["id"] == "test-song-2"
    mst = tmp_path / "plain.mst"
    mst.write_text(SONG.replace("測試歌", "Plain"), encoding="utf-8")
    r = run(main, ["lib", "import", str(mst)])
    assert r.exit_code == 0 and "已匯入 plain" in r.output
    bad = tmp_path / "bad.mstz"
    bad.write_bytes(zip_bytes([("../x", b"1")]))
    r = run(main, ["unpack", str(bad), "--json"])
    assert r.exit_code == 1 and "不安全" in json.loads(r.output)["error"]
    r = run(main, ["lib", "import", str(bad)])
    assert r.exit_code == 1 and "不安全" in r.output
    assert run(main, ["lib", "export", "nope"]).exit_code == 1
