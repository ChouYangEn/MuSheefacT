"""update, migrate, upgrade — keeping the program and the user's data current."""
from __future__ import annotations

import shutil
from pathlib import Path
from typing import Any

import click

from .. import __version__
from . import emit, fail, json_opt, main, read_text


@main.command("update")
@click.option("--check", "check", is_flag=True, help="查 GitHub 上有沒有新版本（會連網；結果快取 update.interval_hours）")
@click.option("--force", is_flag=True, help="不用快取，立刻重新查")
@json_opt
def update_cmd(check: bool, force: bool, as_json: bool) -> None:
    """檢查新版本／說明怎麼更新（本命令不會自己執行 git）。"""
    from .. import update as U
    if not check and not force:
        info = {"current": __version__, "how": U.how_to_update()}
        emit(info, as_json, lambda d: f"目前版本 {d['current']}\n更新方式：{d['how']}\n"
                                      "（mst update --check 查看有沒有新版本）")
        return
    r = U.check_latest(force=force)

    def human(d: dict[str, Any]) -> str:
        lines = [f"目前版本 {d['current']}"]
        if d.get("disabled"):
            lines.append("更新檢查已關閉（config update.check = false）；用 --force 仍可查。")
        elif d.get("error") and not d.get("latest"):
            lines.append(f"查不到最新版本：{d['error']}")
        else:
            lines.append(f"最新版本 {d.get('latest')}（來源：{d.get('source', '?')}{'，快取' if d.get('cached') else ''}）")
            if d.get("newer"):
                lines.append(f"有新版本！{d.get('url')}\n更新方式：{d['how']}")
            else:
                lines.append("已經是最新版本。")
        return "\n".join(lines)

    emit(r, as_json, human)


@main.command("migrate")
@click.option("--dry-run", is_flag=True, help="只列出會做的調整，不改任何檔案")
@click.option("--status", "show_status", is_flag=True, help="列出各資料的格式版本")
@click.option("--store", type=click.Choice(["library", "config"]), help="只調整某一種資料")
@json_opt
def migrate_cmd(dry_run: bool, show_status: bool, store: str | None, as_json: bool) -> None:
    """資料調整器：把曲庫、config.local.json 升到目前格式（先備份；失敗會還原）。伺服器啟動時也會自動跑。"""
    from .. import config
    from .. import migrate as M
    if show_status:
        st = M.status()
        st["library_path"] = str(config.path("library"))
        emit(st, as_json, lambda d: f"曲庫：{d['library_path']}\n" + "\n".join(
            f"{k}: v{v['version'] if v['version'] is not None else '—（沒有資料）'} / 目前 v{v['target']}"
            + (f"（待調整 {len(v['pending'])} 步）" if v["pending"] else "")
            for k, v in d.items() if isinstance(v, dict)))
        return
    rep = M.run_pending(store, dry_run=dry_run)
    rep["library_path"] = str(config.path("library"))
    emit(rep, as_json, lambda d: f"曲庫：{d['library_path']}\n" + M.format_report(d))
    if rep.get("errors"):
        raise SystemExit(1)


def _model_key(song: dict[str, Any]) -> Any:
    """The parsed model without positions / format number (what must survive an upgrade unchanged)."""
    drop = {"src", "textSrc", "end", "col0", "ln", "line", "barB", "a", "b"}  # positions shift by the added header

    def clean(x: Any) -> Any:
        if isinstance(x, dict):
            return {k: clean(v) for k, v in x.items() if k not in drop}
        if isinstance(x, list):
            return [clean(v) for v in x]
        return x
    s = {k: v for k, v in song.items() if k not in ("format", "headerLines", "trivia", "warnings", "lineCount")}
    s["meta"] = {k: v for k, v in (s.get("meta") or {}).items() if k != "mst"}
    return clean(s)


def upgrade_text(text: str, normalize: bool = False) -> tuple[str, list[str]]:
    """-> (upgraded text, problems). Problems non-empty = the upgrade would change the music; caller refuses."""
    from ..parser import parse
    from ..serializer import fmt, set_header, upgrade_v1_to_v2
    before = parse(text)
    base = fmt(text) if normalize else text
    out = set_header(base, "mst", "2") if before.get("format") != 2 and "mst" in (before.get("meta") or {}) else upgrade_v1_to_v2(base)
    after = parse(out)
    problems: list[str] = []
    if after.get("format") != 2:
        problems.append(f"升級後仍不是 v2（format={after.get('format')}）")
    a, b = _model_key(before), _model_key(after)
    if a != b:
        diff = sorted(k for k in set(a) | set(b) if a.get(k) != b.get(k))
        problems.append("用 v2 規則讀會變成不同的譜（不同的欄位：" + "、".join(diff) + "）")
    wa = [w.get("msg") for w in before.get("warnings") or []]
    wb = [w.get("msg") for w in after.get("warnings") or []]
    if len(wb) > len(wa):
        problems.append(f"升級後多了 {len(wb) - len(wa)} 個解析警告：" + "；".join(str(w) for w in wb if w not in wa)[:300])
    return out, problems


@main.command("upgrade")
@click.argument("file")
@click.option("--in-place", "-i", "in_place", is_flag=True, help="直接改寫原檔（先留 FILE.bak）")
@click.option("-o", "out", help="輸出檔（預設 stdout）")
@click.option("--normalize", is_flag=True, help="同時正規化排版（mst fmt）")
@json_opt
def upgrade_cmd(file: str, in_place: bool, out: str | None, normalize: bool, as_json: bool) -> None:
    """把舊格式（v1／沒有 mst: 行）的 .mst 升到目前格式；若升級會改變譜的內容就拒絕並說明原因。"""
    from ..parser import parse
    src = read_text(file)
    if parse(src).get("format") == 2 and not normalize:
        emit({"file": file, "changed": False, "format": 2}, as_json, lambda d: f"{file} 已經是 v2，不需要升級。")
        return
    text, problems = upgrade_text(src, normalize)
    if problems:
        fail("無法安全升級：" + "；".join(problems), as_json, 1, file=file)
    backup = None
    if in_place and file != "-":
        if text != src:
            backup = file + ".bak"
            shutil.copy2(file, backup)
            Path(file).write_text(text, encoding="utf-8", newline="")
    elif out and out != "-":
        Path(out).write_text(text, encoding="utf-8", newline="")
    elif not as_json:
        click.echo(text, nl=False)
        return
    emit({"file": file, "changed": text != src, "format": 2, "backup": backup, "out": out, "text": text}, as_json,
         lambda d: f"已升級 {file}" + (f"（原檔備份 {backup}）" if backup else "") + (f" → {out}" if out else ""))
