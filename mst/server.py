"""Flask app: serves static/ at /, data/ read-only at /data, and the JSON API under /api (docs/API.md)."""
from __future__ import annotations

import base64
import hmac
import io
import os
import re
import threading
import webbrowser
from pathlib import Path
from typing import Any

from flask import Flask, Response, abort, jsonify, request, send_file, send_from_directory
from werkzeug.exceptions import HTTPException

from . import __version__, config, datafiles, jobs, ocr_results
from . import library as L
from . import subst as S
from .parser import parse
from .serializer import fmt as fmt_text

DATA_EXT = (".json", ".mst")
# the Windows launcher (packaging/launcher.pyw) passes a random token; POST /api/quit needs it in CONTROL_HEADER
CONTROL_TOKEN_ENV = "MUSHEEFACT_CONTROL_TOKEN"
CONTROL_HEADER = "X-MuSheefacT-Control"


def _body() -> dict[str, Any]:
    data = request.get_json(silent=True)
    if data is None and request.form:
        data = request.form.to_dict()
    return data if isinstance(data, dict) else {}


_TYPE_NAMES = {str: "字串", int: "整數", bool: "布林值", list: "陣列", dict: "物件"}


def _bad_type(key: str, typ: Any) -> None:
    types = typ if isinstance(typ, tuple) else (typ,)
    abort(400, description=f"欄位 {key} 必須是" + "或".join(_TYPE_NAMES.get(t, t.__name__) for t in types))


def _opt(d: dict[str, Any], key: str, typ: Any = str, *, items: Any = None, choices: tuple[str, ...] = ()) -> Any:
    """Typed optional field -> value or None (missing/null/""); wrong type -> 400 JSON error.

    ``int`` also accepts integer strings (form posts); ``items`` checks list elements; ``choices`` limits strings.
    """
    v = d.get(key)
    if v is None or v == "":
        return None
    if typ is int:
        if isinstance(v, str) and re.fullmatch(r"\s*[+-]?\d+\s*", v):
            return int(v)
        if isinstance(v, bool) or not isinstance(v, int):
            _bad_type(key, int)
        return v
    if not isinstance(v, typ):
        _bad_type(key, typ)
    if items is not None and isinstance(v, list) and not all(isinstance(x, items) for x in v):
        abort(400, description=f"欄位 {key} 的每一項必須是{_TYPE_NAMES.get(items, getattr(items, '__name__', ''))}")
    if choices and v not in choices:
        abort(400, description=f"欄位 {key} 只能是：{'、'.join(choices)}")
    return v


def _key(d: dict[str, Any]) -> str | None:
    """Optional ``key`` field, validated like the CLI's -k (400 for H / Zm / xyz instead of silently using C)."""
    from .export_html import check_key
    try:
        return check_key(_opt(d, "key"))
    except ValueError as exc:
        abort(400, description=str(exc))
        raise


def _need(d: dict[str, Any], key: str, typ: Any = str) -> Any:
    v = _opt(d, key, typ)
    if v is None:
        abort(400, description=f"缺少欄位：{key}")
    return v


def _err(status: int, error: str, detail: str = "", **extra: Any) -> tuple[Response, int]:
    return jsonify({"error": error, "detail": detail, **extra}), status


def create_app() -> Flask:
    cfg = config.get()
    config.ensure_dirs(cfg)
    static_dir = config.path("static")
    app = Flask(__name__, static_folder=str(static_dir), static_url_path="")
    app.config["MAX_CONTENT_LENGTH"] = int(cfg.get("server", {}).get("max_upload_mb", 40)) * 1024 * 1024
    app.json.ensure_ascii = False  # type: ignore[attr-defined]
    app.config["MIGRATION"] = _auto_migrate(cfg)
    # read once and drop it from the environment, so child processes (AI provider CLIs) never see it
    app.config["CONTROL_TOKEN"] = os.environ.pop(CONTROL_TOKEN_ENV, "") or ""
    _register_errors(app)
    _register_control(app)
    _register_static(app, static_dir)
    _register_core(app)
    _register_chords(app)
    _register_library(app)
    _register_ai(app)
    _register_export(app)
    return app


def _auto_migrate(cfg: dict[str, Any]) -> dict[str, Any] | None:
    """Run the adjuster (mst/migrate.py) before serving: relocate the library, upgrade stored data formats."""
    if not cfg.get("migrate", {}).get("auto", True):
        return None
    from . import migrate
    try:
        rep = migrate.run_pending()
    except Exception as exc:  # noqa: BLE001 - never block the app; run_pending already restores on failure
        return {"ok": False, "errors": [{"store": "*", "error": f"{type(exc).__name__}: {exc}"}], "notices": []}
    if rep.get("ran") or rep.get("errors") or (rep.get("relocation") or {}).get("action") in ("moved", "conflict"):
        print(migrate.format_report(rep), flush=True)
    return rep


def _register_control(app: Flask) -> None:
    """GET /api/ping (the launcher's "is it us?" probe) and POST /api/quit (clean stop, launcher token only)."""
    @app.get("/api/ping")
    def api_ping():  # type: ignore[no-untyped-def]
        return jsonify({"app": "MuSheefacT", "version": __version__, "installed": config.is_installed()})

    @app.post("/api/quit")
    def api_quit():  # type: ignore[no-untyped-def]
        want = app.config.get("CONTROL_TOKEN") or ""
        if not want:
            abort(404)
        got = request.headers.get(CONTROL_HEADER, "")
        if not hmac.compare_digest(got.encode("utf-8"), want.encode("utf-8")):
            abort(403, description="需要啟動器的控制碼")
        if not app.testing:  # answer first, then leave (werkzeug's dev server has no clean shutdown hook)
            threading.Timer(0.3, lambda: os._exit(0)).start()
        return jsonify({"ok": True})


def _register_errors(app: Flask) -> None:
    @app.errorhandler(HTTPException)
    def http_err(e: HTTPException):  # type: ignore[no-untyped-def]
        return _err(e.code or 500, e.name, e.description or "")

    @app.errorhandler(Exception)
    def any_err(e: Exception):  # type: ignore[no-untyped-def]
        hint = getattr(e, "hint", "")
        from .ai.provider import ProviderError, ProviderUnavailable
        status = 503 if isinstance(e, ProviderUnavailable) else 502 if isinstance(e, ProviderError) else 500
        app.logger.exception("request failed")
        return _err(status, type(e).__name__, str(e), hint=hint)


def _register_static(app: Flask, static_dir: Path) -> None:
    @app.get("/")
    def index():  # type: ignore[no-untyped-def]
        if not (static_dir / "index.html").is_file():
            abort(404, description="static/index.html 不存在")
        return send_from_directory(static_dir, "index.html")

    @app.get("/config.default.json")
    def default_config():  # type: ignore[no-untyped-def]
        return send_from_directory(config.ROOT, "config.default.json", mimetype="application/json")

    @app.get("/data/<path:rel>")
    def data_file(rel: str):  # type: ignore[no-untyped-def]
        if not rel.lower().endswith(DATA_EXT) or ".." in Path(rel).parts:
            abort(404)
        mime = "application/json" if rel.endswith(".json") else "text/plain; charset=utf-8"
        return send_from_directory(datafiles.data_dir(), rel, mimetype=mime)


def _register_core(app: Flask) -> None:
    @app.get("/api/config")
    def api_config():  # type: ignore[no-untyped-def]
        from .ai.registry import list_providers
        provs = list_providers()
        pub = config.public_subset()
        cur = next((p for p in provs if p["default"]), None)
        pub["ai"]["supports_images"] = bool(cur and cur["supports_images"])
        pub["ai"]["available"] = bool(cur and cur["available"])
        mig = app.config.get("MIGRATION") or {}
        notices = list(mig.get("notices") or []) + [{"id": "migrate-error-" + e["store"], "level": "warn",
                                                    "message": f"資料調整失敗（{e['store']}），已還原原本的資料：{e['error']}"}
                                                   for e in mig.get("errors") or []]
        lib = {"path": str(config.path("library")), "default": config.library_is_default()}
        return jsonify({**pub, "version": __version__, "providers": provs, "data": list(datafiles.DATA_NAMES),
                        "library": lib, "notices": notices})

    @app.get("/api/update")
    def api_update():  # type: ignore[no-untyped-def]
        from . import update
        return jsonify(update.check_latest(force=request.args.get("force") in ("1", "true")))

    @app.get("/api/data/<name>")
    def api_data(name: str):  # type: ignore[no-untyped-def]
        if name not in datafiles.DATA_NAMES:
            abort(404, description=f"沒有資料表 {name}")
        return jsonify(datafiles.get(name))

    @app.get("/api/spec")
    def api_spec():  # type: ignore[no-untyped-def]
        p = config.path("docs") / "MST-SPEC.md"
        if not p.is_file():
            abort(404, description="docs/MST-SPEC.md 不存在")
        return jsonify({"text": p.read_text(encoding="utf-8"), "format": "markdown"})

    @app.get("/api/examples")
    def api_examples():  # type: ignore[no-untyped-def]
        return jsonify([e for e in datafiles.examples_index() if not e.get("missing")])

    @app.get("/api/examples/<eid>")
    def api_example(eid: str):  # type: ignore[no-untyped-def]
        item = next((e for e in datafiles.examples_index() if e["id"] == eid and e.get("file")), None)
        if not item:
            abort(404, description=f"沒有譜例 {eid}")
        rel = re.sub(r"^data/", "", item["file"])
        try:
            text = datafiles.read_text(rel)
        except (OSError, ValueError):
            abort(404, description=f"譜例檔案不存在：{item['file']}")
        return jsonify({**item, "text": text})

    @app.post("/api/parse")
    def api_parse():  # type: ignore[no-untyped-def]
        song = parse(_need(_body(), "text"))
        return jsonify({"song": song, "warnings": song["warnings"], "issues": song["issues"]})

    @app.post("/api/validate")
    def api_validate():  # type: ignore[no-untyped-def]
        from .validate import validate
        res = validate(_need(_body(), "text"))
        return jsonify({"issues": res["issues"], "counts": res["counts"], "ok": res["ok"]})

    @app.post("/api/inspect")
    def api_inspect():  # type: ignore[no-untyped-def]
        from .inspect import inspect_text
        return jsonify(inspect_text(_need(_body(), "text")))

    @app.post("/api/fmt")
    def api_fmt():  # type: ignore[no-untyped-def]
        b = _body()
        return jsonify({"text": fmt_text(_need(b, "text"), bool(b.get("upgrade")))})

    @app.post("/api/transpose")
    def api_transpose():  # type: ignore[no-untyped-def]
        from .cli.core import _semis_for, transpose_full
        b = _body()
        text = _need(b, "text")
        semis = _semis_for(text, _key(b), _opt(b, "semis", int))
        out = transpose_full(text, semis, _opt(b, "capo", int), _opt(b, "mode", choices=("shape", "raise")))
        return jsonify({"text": out, "semis": semis, "key": parse(out)["key"]["name"]})

    @app.post("/api/timeline")
    def api_timeline():  # type: ignore[no-untyped-def]
        from .timeline import build_timeline
        b = _body()
        return jsonify(build_timeline(parse(_need(b, "text")), key=_key(b),
                                       repeats=b.get("repeats", True)))


def _register_chords(app: Flask) -> None:
    @app.post("/api/chords/suggest")
    def api_suggest():  # type: ignore[no-untyped-def]
        b = _body()
        res = S.suggestions(parse(_need(b, "text")), section=_opt(b, "section", int), diatonic=not b.get("all_chromatic"))
        res["style"] = _opt(b, "style")
        return jsonify(res)

    @app.post("/api/chords/apply")
    def api_apply():  # type: ignore[no-untyped-def]
        b = _body()
        ops = _opt(b, "ops", list, items=dict) or []
        return jsonify(S.apply_ops(_need(b, "text"), ops))

    @app.post("/api/chords/simplify")
    def api_simplify():  # type: ignore[no-untyped-def]
        b = _body()
        known = _opt(b, "known", (str, list), items=str)
        if isinstance(known, str):
            preset = next((r for r in S.alt_rules("known_set") if r["id"] == known), None)
            known = preset["chords"] if preset else known.replace(",", " ").split()
        return jsonify(S.simplify(_need(b, "text"), known, _opt(b, "level", choices=("basic", "triad")) or "triad", try_capo=b.get("capo", True)))

    @app.post("/api/chords/capo")
    def api_capo():  # type: ignore[no-untyped-def]
        from . import chords as C
        b = _body()
        song = parse(_need(b, "text"))
        names = [o["name"] for o in S.occurrences(song)]
        w: dict[str, float] = {}
        for n in names:
            w[n] = w.get(n, 0) + 1
        return jsonify({"key": song["key"]["name"],
                        "options": C.suggest_capo(names, song["key"], w, bool(b.get("prefer_open")), song["meta"]["chords"])})

    @app.post("/api/chords/analyze")
    def api_analyze():  # type: ignore[no-untyped-def]
        return jsonify(S.analyze(parse(_need(_body(), "text"))))


def _lib_out(e: dict[str, Any]) -> dict[str, Any]:
    from urllib.parse import quote
    meta = e.get("meta", e)
    out = {**meta, "updatedAt": int(meta.get("updated", 0)) * 1000, **L.verified_state(meta)}
    if meta.get("source_images"):
        out["source_image_urls"] = [f"/api/library/{quote(meta['id'])}/images/{quote(n)}" for n in meta["source_images"]]
    if "text" in e:
        out.update(text=e["text"], mst=e["text"])
    if "layouts" in e and isinstance(e["layouts"], dict):
        out["layout_presets"] = e["layouts"]  # the full layouts.json (MST-SPEC §14.3); out["layouts"] = names
    return out


def _download_name(title: str, fallback: str) -> str:
    stem = re.sub(r'[\\/:*?"<>|\x00-\x1f]+', "_", title or "").strip(" ._") or fallback
    return stem[:80] + ".mstz"


def _decode_images(items: Any) -> tuple[list[tuple[str, bytes]], list[str]]:
    """-> (new images [(name, bytes)], names of stored images to keep).

    Data URLs are new uploads (a non-image payload is rejected later with 400). A bare string / ``{name}`` without
    a payload is a reference to an already stored image, unless it is strict base64 of a real image.
    """
    new: list[tuple[str, bytes]] = []
    keep: list[str] = []
    for i, it in enumerate(items or []):
        name, data = f"image{i + 1}.png", it
        if isinstance(it, dict):
            name, data = str(it.get("name") or name), it.get("data") or it.get("dataUrl") or ""
            if not data and it.get("name"):
                keep.append(name)
                continue
        if not isinstance(data, str):
            continue
        m = re.match(r"^data:[^;,]*;base64,(.*)$", data, re.S)
        if m:
            try:
                new.append((name, base64.b64decode(m.group(1))))
            except ValueError:
                abort(400, description=f"圖片 {name} 的 base64 無法解碼")
            continue
        try:
            raw = base64.b64decode(data, validate=True)
        except ValueError:
            raw = b""
        if raw and L.image_kind(raw):
            new.append((name, raw))
        else:
            keep.append(data)  # e.g. "01-image1.png" re-sent by the client
    return new, keep


def _lib_id(sid: str) -> str:
    try:
        return L.safe_id(sid)
    except ValueError as exc:
        abort(400, description=str(exc))
        raise  # unreachable (abort raises)


def _register_library(app: Flask) -> None:
    @app.get("/api/library")
    def lib_list():  # type: ignore[no-untyped-def]
        q = request.args.get("q")
        rows = L.search(q) if q else L.list_songs()
        return jsonify({"items": [_lib_out(r) for r in rows]})

    @app.get("/api/library/<sid>")
    def lib_get(sid: str):  # type: ignore[no-untyped-def]
        e = L.get(_lib_id(sid))
        if not e:
            abort(404, description=f"曲庫沒有 {sid}")
        return jsonify(_lib_out(e))

    def _lib_save(sid: str | None):  # type: ignore[no-untyped-def]
        b = _body()
        text = _opt(b, "mst") or _opt(b, "text")
        if not text:
            abort(400, description="缺少欄位：mst（或 text）")
        # optional layout presets saved with the song (MST-SPEC §14.3): checked before anything is written
        presets = b.get("layout_presets")
        if presets is not None:
            from . import songpkg as P
            try:
                names = P.layout_names(P.validate_layouts(presets))
            except ValueError as exc:
                abort(400, description=str(exc))
            active = b.get("active_layout")
            if active is not None and active not in names:
                abort(400, description=f"沒有叫「{active}」的排版")
        try:
            new, keep = _decode_images(b.get("images") or b.get("source_images"))
            e = L.save(text, sid, new, keep)
            if presets is not None:
                L.set_layouts(e["id"], presets, b.get("active_layout"))
                e = L.get(e["id"]) or e
        except ValueError as exc:  # bad id / not an image
            abort(400, description=str(exc))
        return jsonify(_lib_out(e))

    @app.post("/api/library")
    def lib_create():  # type: ignore[no-untyped-def]
        """New song: the server picks a free id (library.new_id), so a same-titled song is never overwritten."""
        return _lib_save(None)

    @app.put("/api/library/<sid>")
    def lib_put(sid: str):  # type: ignore[no-untyped-def]
        return _lib_save(sid)

    @app.post("/api/library/<sid>/verify")
    def lib_verify(sid: str):  # type: ignore[no-untyped-def]
        """{verified: true|false, note?} — 人工檢查通過 against the song's current text (or clear it)."""
        b = _body()
        e = L.set_verified(_lib_id(sid), bool(b.get("verified", True)), str(b.get("note") or ""))
        if not e:
            abort(404, description=f"曲庫沒有 {sid}")
        return jsonify(_lib_out(e))

    @app.get("/api/library/<sid>/images/<name>")
    def lib_image(sid: str, name: str):  # type: ignore[no-untyped-def]
        p = L.image_path(_lib_id(sid), name)
        if not p:
            abort(404, description=f"曲庫 {sid} 沒有圖片 {name}")
        return send_from_directory(p.parent, p.name)

    @app.get("/api/library/<sid>/export.mstz")
    def lib_export(sid: str):  # type: ignore[no-untyped-def]
        """The song as a .mstz package (MST-SPEC §14)."""
        r = L.export_package(_lib_id(sid))
        if not r:
            abort(404, description=f"曲庫沒有 {sid}")
        data, m = r
        resp = send_file(io.BytesIO(data), mimetype="application/zip", max_age=0)
        from urllib.parse import quote
        name = _download_name(str(m.get("title") or ""), m["id"])
        # ASCII fallback = the id (werkzeug would strip a Chinese title down to ".mstz")
        resp.headers["Content-Disposition"] = f"attachment; filename=\"{m['id'] if m['id'].isascii() else 'song'}.mstz\"; filename*=UTF-8''{quote(name)}"
        return resp

    @app.post("/api/library/import")
    def lib_import():  # type: ignore[no-untyped-def]
        """multipart ``file`` (.mstz or .mst; or the raw body + ?filename=) -> a new library song (never overwrites)."""
        f = request.files.get("file")
        data, name = (f.read(), f.filename or "") if f else (request.get_data(), request.args.get("filename", ""))
        if not data:
            abort(400, description="缺少檔案（multipart 欄位 file：.mstz 或 .mst）")
        try:
            e, info = L.import_file(data, name)
        except ValueError as exc:  # PackageError: a bad / hostile package, or not text
            abort(400, description=str(exc))
        out = _lib_out(L.get(e["id"]) or e)
        out.update(imported=info["kind"], requested_id=info["requested_id"], ignored=info["ignored"])
        return jsonify(out)

    @app.get("/api/library/<sid>/layouts")
    def lib_layouts_get(sid: str):  # type: ignore[no-untyped-def]
        r = L.get_layouts(_lib_id(sid))
        if r is None:
            abort(404, description=f"曲庫沒有 {sid}")
        return jsonify(r)

    @app.put("/api/library/<sid>/layouts")
    def lib_layouts_put(sid: str):  # type: ignore[no-untyped-def]
        """{version, layouts: [...], active_layout?} — layout presets (MST-SPEC §14.3); never changes the content."""
        b = _body()
        try:
            r = L.set_layouts(_lib_id(sid), b, b["active_layout"] if "active_layout" in b else L._KEEP)
        except ValueError as exc:
            abort(400, description=str(exc))
        if r is None:
            abort(404, description=f"曲庫沒有 {sid}")
        return jsonify(r)

    @app.delete("/api/library/<sid>")
    def lib_delete(sid: str):  # type: ignore[no-untyped-def]
        if not L.delete(_lib_id(sid)):
            abort(404, description=f"曲庫沒有 {sid}")
        return jsonify({"deleted": True, "id": sid})


def _ocr_out(m: dict[str, Any]) -> dict[str, Any]:
    from urllib.parse import quote
    out = {**m, "createdAt": int(float(m.get("created") or 0) * 1000)}
    out["image_urls"] = [f"/api/ocr/results/{quote(m['id'])}/images/{quote(n)}" for n in m.get("images") or []]
    if "text" in m:
        out["mst"] = m["text"]
    return out


def _register_ai(app: Flask) -> None:
    @app.get("/api/ai/providers")
    def ai_providers():  # type: ignore[no-untyped-def]
        from .ai.registry import list_providers
        return jsonify(list_providers())

    @app.post("/api/ai/compose")
    def ai_compose():  # type: ignore[no-untyped-def]
        from .ai.compose import compose
        b = _body()
        return jsonify(compose(_need(b, "prompt"), _opt(b, "text"), provider=_opt(b, "provider"), model=_opt(b, "model")))

    @app.post("/api/ocr")
    def ai_ocr():  # type: ignore[no-untyped-def]
        from .ai import registry
        from .ai.ocr import ocr_images, require_images, validate_images
        files = request.files.getlist("images[]") or request.files.getlist("images")
        if not files:
            abort(400, description="請上傳 images[]")
        images = [f.read() for f in files]
        names = [f.filename or f"image{i + 1}.png" for i, f in enumerate(files)]
        try:
            validate_images(images, [f.filename or "" for f in files])
        except ValueError as exc:
            abort(400, description=str(exc))
        form = request.form
        provider = form.get("provider") or None
        require_images(registry.get(provider))  # fail fast (503) when unavailable / text-only
        kwargs = {"mode": form.get("mode") or None, "hint": form.get("hint") or "", "model": form.get("model") or None,
                  "provider": provider}

        def keep(job_id: str, res: dict[str, Any]) -> None:
            """safety net: the result (+ page images) also goes to <paths.cache>/ocr-results/ (mst/ocr_results.py)"""
            if str(res.get("text") or "").strip():
                res["result_id"] = ocr_results.save(job_id, res, list(zip(names, images)), mode=kwargs["mode"],
                                                    hint=kwargs["hint"])

        if form.get("sync") in ("1", "true"):
            res = ocr_images(images, **kwargs)
            try:
                keep("sync", res)
            except Exception:  # never lose the answer itself because the copy failed
                app.logger.exception("could not keep the OCR result")
            return jsonify(res)
        jid = jobs.submit(lambda progress: ocr_images(images, progress=progress, **kwargs), kind="ocr", on_done=keep)
        return jsonify({"job_id": jid, "status": "running"}), 202

    @app.get("/api/ocr/results")
    def ocr_results_list():  # type: ignore[no-untyped-def]
        """Recently finished OCR results kept on disk (newest first); ?limit=N, ?job_id=<id>."""
        try:
            limit = int(request.args.get("limit") or 0) or None
        except ValueError:
            abort(400, description="limit 必須是整數")
        items = ocr_results.list_results(limit, request.args.get("job_id") or None)
        return jsonify({"items": [_ocr_out(m) for m in items], "keep": ocr_results.keep_count()})

    @app.get("/api/ocr/results/<rid>")
    def ocr_result_get(rid: str):  # type: ignore[no-untyped-def]
        m = ocr_results.get(rid)
        if not m:
            abort(404, description=f"沒有讀圖結果 {rid}")
        return jsonify(_ocr_out(m))

    @app.get("/api/ocr/results/<rid>/images/<name>")
    def ocr_result_image(rid: str, name: str):  # type: ignore[no-untyped-def]
        p = ocr_results.image_path(rid, name)
        if not p:
            abort(404, description=f"讀圖結果 {rid} 沒有圖片 {name}")
        return send_from_directory(p.parent, p.name)

    @app.post("/api/ocr/results/<rid>/save")
    def ocr_result_save(rid: str):  # type: ignore[no-untyped-def]
        """Save a kept result to the library (with its page images, unverified); saving twice returns the same song."""
        try:
            r = ocr_results.save_to_library(rid)
        except ValueError as exc:
            abort(400, description=str(exc))
        if not r:
            abort(404, description=f"沒有讀圖結果 {rid}")
        e, created = r
        return jsonify({**_lib_out(e), "created": created}), 201 if created else 200

    @app.get("/api/jobs/<jid>")
    def job_status(jid: str):  # type: ignore[no-untyped-def]
        j = jobs.get(jid)
        if not j:
            abort(404, description=f"沒有工作 {jid}")
        return jsonify(j)

    @app.get("/api/tools-manifest")
    def tools_manifest():  # type: ignore[no-untyped-def]
        from .ai.design import FORMATS, manifest
        fmt = request.args.get("format") or FORMATS[0]
        if fmt not in FORMATS:
            return _err(400, "Bad Request", f"不支援的 format：{fmt}（可用：{'、'.join(FORMATS)}）", formats=list(FORMATS))
        return jsonify(manifest(fmt))


def _register_export(app: Flask) -> None:
    @app.post("/api/export/midi")
    def export_midi():  # type: ignore[no-untyped-def]
        from .midi import song_to_midi
        b = _body()
        song = parse(_need(b, "text"))
        data = song_to_midi(song, key=_key(b), bpm=_opt(b, "bpm", int), click=b.get("click", True))
        name = re.sub(r"[^\w\-]+", "_", song["meta"].get("title") or "song", flags=re.U) + ".mid"
        return Response(data, mimetype="audio/midi",
                        headers={"Content-Disposition": f"attachment; filename*=UTF-8''{_quote(name)}"})

    @app.post("/api/export/html")
    def export_html():  # type: ignore[no-untyped-def]
        from .export_html import build_html
        b = _body()
        html = build_html(_need(b, "text"), view=_opt(b, "view"), key=_key(b), capo=_opt(b, "capo", int))
        return Response(html, mimetype="text/html", headers={"Content-Disposition": "attachment; filename=musheefact.html"})


def _quote(s: str) -> str:
    from urllib.parse import quote
    return quote(s)


def run(open_browser: bool | None = None) -> None:
    """Start the dev server (127.0.0.1 by default) and open the browser once."""
    import sys
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            try:
                stream.reconfigure(errors="replace")
            except (ValueError, OSError):
                pass
    cfg = config.get()
    srv = cfg.get("server", {})
    host, port = srv.get("host", "127.0.0.1"), int(srv.get("port", 5002))
    app = create_app()
    want = srv.get("open_browser", True) if open_browser is None else open_browser
    url = f"http://{host}:{port}/"
    if want:
        threading.Timer(1.0, lambda: webbrowser.open(url)).start()
    print(f"MuSheefacT {__version__} → {url}  （Ctrl+C 結束）", flush=True)
    print(f"曲庫：{config.path('library')}", flush=True)
    app.run(host=host, port=port, debug=False, use_reloader=False, threaded=True)
