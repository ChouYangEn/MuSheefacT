"""chords suggest / apply / simplify / capo / analyze, patterns list."""
from __future__ import annotations

import json
from typing import Any

import click

from .. import chords as C
from .. import patterns as PT
from .. import subst as S
from ..parser import parse, parse_time
from . import emit, fail, json_opt, main, read_text, write_text


@main.group("chords")
def chords_grp() -> None:
    """和弦替代、過渡、簡化、capo、分析。"""


def _sug_human(sg: dict[str, Any]) -> str:
    out = [f"調：{sg['key']}"]
    for c in sg["chords"]:
        out.append(f"[{c['name']}] ×{c['count']}" + (f"  （{c['slash']['type']}）" if c.get("slash") else ""))
        out += [f"    → {a['name']:10} {a['why']}" for a in c["alts"]]
        out += [f"    ⇢ {e['name']:10} {e['why']}" for e in c.get("easier") or []]
    if sg["passing"]:
        out.append("過渡和弦：")
        out += [f"  {g['from']} → [{g['insert']}] → {g['to']}  ×{len(g['pairs'])}（放得下 {g['fit']}）  {g['why']}" for g in sg["passing"]]
    return "\n".join(out)


@chords_grp.command("suggest")
@click.argument("file")
@click.option("--section", type=int, help="只看第幾段（0 起）")
@click.option("--style", type=click.Choice(["worship", "pop", "jazz", "folk"]), help="風格（目前規則尚未依風格加權）")
@click.option("--all-chromatic", is_flag=True, help="不做調內檢查")
@json_opt
def suggest_cmd(file: str, section: int | None, style: str | None, all_chromatic: bool, as_json: bool) -> None:
    """列出替代／過渡和弦建議（附原因）。"""
    sg = S.suggestions(parse(read_text(file)), section=section, diatonic=not all_chromatic)
    sg["style"] = style
    if not as_json:
        sg.pop("progressions", None)
    emit(sg, as_json, _sug_human)


@chords_grp.command("apply")
@click.argument("file")
@click.option("--op", "ops", multiple=True, required=True, help='JSON，例 {"op":"replace","from":"G","to":"Gmaj7"}（可重複）')
@click.option("-o", "out")
@click.option("-i", "in_place", is_flag=True)
@json_opt
def apply_cmd(file: str, ops: tuple[str, ...], out: str | None, in_place: bool, as_json: bool) -> None:
    """套用建議 ops（replace / passing / progression / remove）。"""
    try:
        parsed_ops = []
        for o in ops:
            v = json.loads(o)
            parsed_ops.extend(v if isinstance(v, list) else [v])
    except ValueError as exc:
        fail(f"--op 不是合法 JSON：{exc}", as_json)
    res = S.apply_ops(read_text(file), parsed_ops)
    if as_json:
        emit(res, True)
    else:
        write_text(file if in_place else out, res["text"])


@chords_grp.command("simplify")
@click.argument("file")
@click.option("--known", help='我會的和弦，例 "C G Am F"；或預設組 id（c_6p2、g_6p2、open8、g_family、learn_c）')
@click.option("--level", type=click.Choice(["basic", "triad"]), default="triad")
@click.option("--no-capo", is_flag=True, help="不要嘗試 capo")
@click.option("-o", "out")
@json_opt
def simplify_cmd(file: str, known: str | None, level: str, no_capo: bool, out: str | None, as_json: bool) -> None:
    """簡化和弦／限定「我會的和弦」。"""
    names = None
    if known:
        preset = next((r for r in S.alt_rules("known_set") if r["id"] == known.strip()), None)
        names = preset["chords"] if preset else known.replace(",", " ").split()
    res = S.simplify(read_text(file), names, level, try_capo=not no_capo)
    if as_json:
        emit(res, True)
        return
    for c in res["changes"]:
        click.echo(f"{c['from']} → {c['to'] or '（刪除）'}  {c['why']}", err=True)
    if res["unresolved"]:
        click.echo("仍不在清單內：" + " ".join(res["unresolved"]), err=True)
    if res["capo"]:
        click.echo(f"建議 capo {res['capo']}", err=True)
    write_text(out, res["text"])


@chords_grp.command("capo")
@click.argument("file")
@click.option("--prefer-open", is_flag=True)
@json_opt
def capo_cmd(file: str, prefer_open: bool, as_json: bool) -> None:
    """建議 capo 與手型調（音高不變）。"""
    song = parse(read_text(file))
    names = [o["name"] for o in S.occurrences(song)]
    weights: dict[str, float] = {}
    for n in names:
        weights[n] = weights.get(n, 0) + 1
    res = C.suggest_capo(names, song["key"], weights, prefer_open, song["meta"]["chords"])
    emit({"key": song["key"]["name"], "options": res}, as_json,
         lambda r: "\n".join(f"capo {o['capo']}：彈 {o['shape_key']} 調手型  分數 {o['total']}  橫按 {o['barres']}  " +
                             " ".join(f"{k}→{v}" for k, v in o["shapes"].items()) for o in r["options"]))


@chords_grp.command("analyze")
@click.argument("file")
@json_opt
def analyze_cmd(file: str, as_json: bool) -> None:
    """級數分析、功能、調性偵測、旋律衝突。"""
    res = S.analyze(parse(read_text(file)))

    def human(r: dict[str, Any]) -> str:
        out = [f"調：{r['key']}  偵測：" + ", ".join(f"{d['key']}({d['confidence']:.2f})" for d in r["detected_keys"])]
        if r.get("key_note"):
            out.append("！" + r["key_note"])
        seen = set()
        for c in r["chords"]:
            if c["name"] in seen or c.get("unparsed"):
                continue
            seen.add(c["name"])
            out.append(f"  {c['name']:8} {c.get('roman', ''):8} {c.get('jianpu', ''):6} {c.get('function_label', '')} {c.get('label') or ''}")
        out += [f"  衝突：第 {x['line']} 行第 {x['measure']} 小節 [{x['chord']}] 旋律 {x['note']}（{x['interval']} 半音）" +
                (f" → 試 {x['fix']}" if x["fix"] else "") for x in r["clashes"]]
        return "\n".join(out)

    emit(res, as_json, human)


@main.group("patterns")
def patterns_grp() -> None:
    """刷法與分散指法。"""


@patterns_grp.command("list")
@click.option("--time", "time_", help="拍號，例 4/4")
@click.option("--kind", type=click.Choice(["all", "strum", "arp"]), default="all")
@json_opt
def patterns_list(time_: str | None, kind: str, as_json: bool) -> None:
    """列出刷法／分散型。"""
    res = PT.list_patterns(parse_time(time_) if time_ else None, kind)

    def human(r: dict[str, Any]) -> str:
        out = []
        for p in r.get("strums", []):
            out.append(f"strum {p['id']:6} {p['s']:18} {p['meter']}  {p['name']}")
        for p in r.get("picks", []):
            out.append(f"arp   {p['id']:6} {p['seq']:18} {p['meter']}  {p['name']}")
        return "\n".join(out)

    emit(res, as_json, human)
