"""Regression tests for confirmed core bugs (parser / theory / timeline / midi / subst / validate)."""
from mst import subst as S
from mst.parser import parse, transpose_text


# -- 1. section headers are not chords
def test_transpose_text_skips_section_headers_but_moves_section_key():
    src = "key: C\n\n[Chorus]\n[C]hello\n\n[Bridge x2 @key=D] # b\n| [F] 1 2 3 4 |\n\n[A]\n| [C] 1 - - - |\n"
    out = transpose_text(src, 2)
    assert "[Chorus]" in out and "[A]\n" in out
    assert "[Bridge x2 @key=E] # b" in out
    assert "[D]hello" in out and "[G] 1 2 3 4" in out


def test_subst_text_edits_skip_section_headers():
    t = "key: C\n\n[A]\n| [A] 1 - - - |\n"
    assert S.remove_chord(t, "A")["text"] == "key: C\n\n[A]\n| 1 - - - |\n"
    assert S.replace_chord(t, "A", "Am")["text"] == "key: C\n\n[A]\n| [Am] 1 - - - |\n"


# -- 5. header keys only before the first section
def test_header_keys_ignored_after_first_section():
    s = parse("title: X\nkey: C\n\n[Verse]\n| 1 2 3 4 |\nkey: G\ncapo: 3\n| 5 6 7 1' |\n")
    assert s["meta"]["key"] == "C" and s["key"]["name"] == "C" and s["meta"]["capo"] == 0
    assert [ln["type"] for ln in s["sections"][0]["lines"]] == ["melody", "text", "text", "melody"]


# -- 18. "x" repeat marker needs whitespace before it
def test_section_name_ending_in_x_digit():
    s = parse("[Sax 2]\n| 1 2 3 4 |\n[Chorus x2]\n| 1 2 3 4 |\n")
    assert [(x["name"], x["repeat"]) for x in s["sections"]] == [("Sax 2", 1), ("Chorus", 2)]


# -- 4. bar-initial "-" after a rest / slash / x does not resurrect the last pitched note
def test_bar_start_ext_after_rest_is_rest():
    from mst.serializer import serialize
    for src in ("| 1 2 3 0 | - 5 5 5 |\n", "| 1 2 3 / | - 5 5 5 |\n", "| 1 2 3 x | - 5 5 5 |\n"):
        s = parse(src)
        first = s["sections"][0]["lines"][0]["measures"][1]["notes"][0]
        assert first["kind"] == "rest" and first["isExt"], src
        assert not s["sections"][0]["lines"][0]["measures"][0]["notes"][2].get("tie")
        assert serialize(s) == src
    first = parse("| 1 2 3 4 | - 5 5 5 |\n")["sections"][0]["lines"][0]["measures"][1]["notes"][0]
    assert first["kind"] == "note" and first["degree"] == 4 and first["tiedFrom"]


# -- 11. standalone punctuation in lyrics attaches to the previous syllable
def test_lyrics_standalone_punctuation():
    def lyr(t):
        s = parse(t)
        return [n["lyric"][0]["text"] for m in s["sections"][0]["lines"][0]["measures"] for n in m["notes"]
                if n.get("lyric")], s["warnings"]
    assert lyr("| 1 2 3 4 |\nw: 我來 ， 了 啊\n") == (["我", "來，", "了", "啊"], [])
    assert lyr("| 1 2 3 4 |\nw: love , joy peace hope\n") == (["love,", "joy", "peace", "hope"], [])
    assert lyr("| 1 2 3 4 |\nw: 「我 來 了 啊\n") == (["「我", "來", "了", "啊"], [])


# -- 13. beat check: only the song's first / last measure may be short; overfull always flagged
def test_beat_check_line_ends_and_overfull():
    from mst.validate import validate
    t = "title: x\n| 1 2 | 1 2 3 4 5 6 |\n| 1 2 3 4 | 1 2 3 |\n| 1 2 3 4 | 1 2 |\n"
    ws = parse(t)["warnings"]
    assert [(w["line"], w["mi"]) for w in ws] == [(2, 1), (3, 1)]
    assert "超過" in ws[0]["msg"]
    assert [i["code"] for i in validate(t)["issues"] if i["severity"] == "error"] == ["beats", "beats"]
    s = parse("| 1 2 3 4 5 |\n")
    assert len(s["warnings"]) == 1  # a single (first == last) measure: overfull still flagged


# -- 2a. section @time= (parser)
def test_section_time_attr_and_restore():
    s = parse("time: 4/4\n\n[A]\n| 1 2 3 4 |\n\n[B @time=3/4]\n| 1 2 3 | 1 2 3 | 1 2 3 |\n\n[C]\n| 1 2 3 4 | 1 2 3 4 |\n")
    assert s["warnings"] == []
    times = [[m["time"]["num"] for m in sec["lines"][0]["measures"]] for sec in s["sections"]]
    assert times == [[4], [3, 3, 3], [4, 4]]
    assert s["sections"][1]["lines"][0]["measures"][0]["timeChange"]
    assert s["sections"][2]["lines"][0]["measures"][0]["timeChange"]


# -- (e) impossible time signatures fall back to 4/4 with a warning
def test_bad_time_signature_falls_back():
    from mst.serializer import serialize
    from mst.timeline import build_timeline
    for src in ("time: 4/0\n| [G] | 1 2 3 4 |\n", "[A @time=0/0]\n| 1 2 3 4 |\n", "| 1 2 3 4 | <4/0> 1 2 3 4 |\n",
                "time: 3/5\n| 1 2 3 4 |\n"):
        s = parse(src)
        assert len(s["warnings"]) == 1 and "4/4" in s["warnings"][0]["msg"], src
        assert all(m["time"] == {"num": 4, "den": 4} for sec in s["sections"] for ln in sec["lines"] for m in ln["measures"])
        assert build_timeline(s)["total"] > 0
        assert serialize(s) == src


# -- (f) progression plan keeps optional chords
def test_apply_plan_keeps_optional_marker():
    t = "key: C\n[V]\n| [(C)] 1 2 3 4 | [G] 1 2 3 4 |\n"
    assert S.apply_progression(t, 0, "4 5")["text"] == "key: C\n[V]\n| [(F)] 1 2 3 4 | [G] 1 2 3 4 |\n"


# -- 7. repeats: third ending, [X x2] voltas
def _order(t):
    from mst.timeline import collect_measures, expand_repeats
    return [(o["idx"], o["pass"]) for o in expand_repeats(collect_measures(parse(t)))]


def test_three_endings_and_section_repeat_voltas():
    assert _order("|: 1 - - - | <1.2.> 2 - - - :| <3.> 3 - - - ||\n") == [(0, 1), (1, 1), (0, 2), (1, 2), (0, 3), (2, 3)]
    assert _order("|: 1 - - - | <1.> 2 - - - :| <2.> 3 - - - ||\n") == [(0, 1), (1, 1), (0, 2), (2, 2)]
    assert [i for i, _ in _order("| 1 - - - | 2 - - - <Fine> | |: 3 - - - :| 4 - - - <D.C. al Fine> |\n")] == [0, 1, 2, 2, 3, 0, 1]
    assert _order("[Chorus x2]\n| 1 - - - | <1.> 2 - - - | <2.> 3 - - - |\n") == [(0, 1), (1, 1), (3, 2), (5, 2)]
    assert _order("[C]\n| 1 - - - | <1.> 2 - - - | <2.> 3 - - - |\n[V]\n| 5 - - - |\n>> C x2\n") == \
        [(0, 1), (1, 1), (3, 1), (4, 1), (5, 1), (7, 2), (9, 2)]


# -- 6c. >> refs keep the source section (its strum / tempo / key)
def test_ref_keeps_source_section():
    from mst.timeline import build_timeline
    s = parse("[Chorus @strum=DDDD]\n| [G] 1 2 3 4 |\n\n[Verse @strum=UUUU]\n| [C] 1 2 3 4 |\n>> Chorus\n")
    tl = build_timeline(s)
    assert ["".join(x["tok"] for x in pm["slots"]) for pm in tl["played"]] == ["DDDD", "UUUU", "DDDD"]
    assert [x["name"] for x in tl["sections"]] == ["Chorus", "Verse", "Chorus"]


# -- 6. tempo map: section @tempo reverts, <=N> lasts to the next section
def _tempos(t):
    from mst import midi as M
    from mst.timeline import build_timeline
    s = parse(t)
    tl = build_timeline(s)
    M._tempo_changes(s, tl)
    return [c for pm in tl["played"] for c in pm["tempo_changes"]]


def test_section_tempo_reverts_and_inline_tempo_persists():
    assert _tempos("tempo: 60\n\n[A @tempo=120]\n| 1 2 3 4 |\n\n[B]\n| 1 2 3 4 |\n") == \
        [{"tick": 0, "bpm": 120}, {"tick": 192, "bpm": 60}]
    assert _tempos("tempo: 60\n\n[A @tempo=120]\n| 1 2 3 <=90> 4 |\n| 1 2 3 4 |\n") == \
        [{"tick": 0, "bpm": 120}, {"tick": 144, "bpm": 90}]
    assert _tempos("tempo: 60\n[C @tempo=100]\n| 1 2 3 4 |\n[V]\n| 1 2 3 4 |\n>> C\n") == \
        [{"tick": 0, "bpm": 100}, {"tick": 192, "bpm": 60}, {"tick": 384, "bpm": 100}]


# -- 2b. section @key, capo-mode raise, swing in playback
def _midis(t, **kw):
    from mst.timeline import build_timeline
    return [n["midi"] for pm in build_timeline(parse(t), **kw)["played"] for n in pm["notes"]]


def test_section_key_capo_raise_swing_playback():
    from mst.timeline import build_timeline
    assert _midis("key: C\n\n[A]\n| 1 - - - |\n\n[B @key=E]\n| 1 - - - |\n") == [60, 64]
    assert _midis("key: C\n\n[A]\n| 1 - - - |\n\n[B @key=E]\n| 1 - - - |\n", key="D") == [62, 66]
    tl = build_timeline(parse("key: C\ncapo: 2\ncapo-mode: raise\n| [C] 1 - - - |\n"))
    assert tl["played"][0]["notes"][0]["midi"] == 62 and tl["played"][0]["chords"][0]["name"] == "D"
    tl = build_timeline(parse("key: C\ncapo: 2\n| [C] 1 - - - |\n"))  # one rule: no capo-mode needed, it sounds 2 higher
    assert tl["played"][0]["notes"][0]["midi"] == 62 and tl["played"][0]["chords"][0]["name"] == "D"
    tl = build_timeline(parse("key: C\nswing: 0.75\n| 1_ 2_ 3 4_ 5_ 6 |\n"))
    assert [(n["tick"], n["dur"]) for n in tl["played"][0]["notes"]] == [(0, 36), (36, 12), (48, 48), (96, 36), (132, 12), (144, 48)]
    tl = build_timeline(parse("key: C\nswing: 0.75\n\n[A @swing=0.5]\n| 1_ 2_ 3 4 5 |\n"))
    assert [n["tick"] for n in tl["played"][0]["notes"]][:2] == [0, 24]


# -- 15. pickup bar strums the tail of the pattern
def test_pickup_strum_takes_pattern_tail():
    from mst import patterns as PT
    from mst.timeline import build_timeline
    pm = build_timeline(parse("time: 4/4\nstrum: D-DU-UDU\n\n[A]\n| [G] 5_ 6_ | [C] 1 - - - |\n"))["played"]
    assert [(x["tick"] - pm[0]["start"], x["tok"]) for x in pm[0]["slots"]] == [(0, "D"), (24, "U")]
    assert "".join(x["tok"] for x in pm[1]["slots"]) == "D-DU-UDU"
    assert [s["tok"] for s in PT.strum_bar_steps("D-DU-UDU", 72, {"num": 4, "den": 4}, True, 192)] == ["U", "D", "U"]


# -- 14 / 16. MIDI: time-signature changes, no tuplet drift
def _midi_events(data):
    import struct
    i, tracks = 14, []
    while i < len(data):
        ln = struct.unpack(">I", data[i + 4:i + 8])[0]
        tracks.append(data[i + 8:i + 8 + ln])
        i += 8 + ln
    out = []
    for tr in tracks:
        i = t = 0
        ev = []
        while i < len(tr):
            d = 0
            while True:
                c = tr[i]
                i += 1
                d = (d << 7) | (c & 0x7F)
                if not c & 0x80:
                    break
            t += d
            st = tr[i]
            if st == 0xFF:
                ln = tr[i + 2]
                ev.append((t, "meta", tr[i + 1], bytes(tr[i + 3:i + 3 + ln])))
                i += 3 + ln
            else:
                ev.append((t, st, tr[i + 1]))
                i += 2 if (st & 0xF0) in (0xC0, 0xD0) else 3
        out.append(ev)
    return out


def test_midi_time_signature_changes_and_tuplet_ticks():
    from mst.midi import song_to_midi
    tr = _midi_events(song_to_midi(parse("time: 4/4\n| 1 2 3 4 | <3/4> 1 2 3 | 1 2 3 |\n"), click=False))
    assert [(e[0], e[3][:2]) for e in tr[0] if e[2] == 0x58] == [(0, b"\x04\x02"), (1920, b"\x03\x02")]
    tr = _midi_events(song_to_midi(parse("time: 4/4\n[A @time=3/4]\n| 1 2 3 |\n[B]\n| 1 2 3 4 |\n"), click=False))
    assert [(e[0], e[3][:2]) for e in tr[0] if e[2] == 0x58] == [(0, b"\x03\x02"), (1440, b"\x04\x02")]
    tr = _midi_events(song_to_midi(parse("tempo: 60\n| {7 1__ 2__ 3__ 4__ 5__ 6__ 7__} 1 2 3 | 1 - - - |\n"), click=False))
    ons = [e[0] for e in tr[1] if e[1] == 0x90]
    assert ons == [round(480 * k / 7) for k in range(7)] + [480, 960, 1440, 1920]


# -- 8. minor-key chromatic numerals
def test_minor_key_numerals():
    from mst import theory as T
    am = T.parse_key("Am")
    got = [T.chord_to_numeral(T.parse_chord(n), am) for n in ["G#dim", "F#m7b5", "C#", "E", "G", "Bb", "Eb"]]
    assert got == ["#viidim", "#vi7b5", "#III", "V", "VII", "bII", "bV"]
    assert T.chord_to_numeral(T.parse_chord("Bb"), T.parse_key("C")) == "bVII"


# -- lock comments with trailing text
def test_lock_comment_with_trailing_text():
    def lock(c):
        ml = parse("| 1 2 3 4 | 5 6 7 1 | " + c + "\n")["sections"][0]["lines"][0]
        return bool(ml.get("locked")), ml.get("lockedMeasures")
    assert lock("# ✓") == (True, None)
    assert lock("# ✓ 1 2") == (False, [1, 2])
    assert lock("# ✓ 1  @src image=1 line=2") == (False, [1])
    assert lock("# ✓  checked by ear") == (True, None)
    assert lock("# ok, done") == (True, None)
    assert lock("# okay then") == (False, None)
    assert lock("# ? ✓") == (False, None)


# -- 9. C6/9: "/" is a bass only before A-G
def test_six_nine_chord():
    from mst import theory as T
    from mst.validate import validate
    c = T.parse_chord("C6/9")
    assert (c["root"], c["quality"], c["bass"]) == ("C", "6/9", None)
    assert T.chord_tones(c)["pcs"] == [0, 4, 7, 9, 2]
    assert T.parse_chord("C6/9/E")["bass"] == "E" and T.parse_chord("D/F#")["bass"] == "F#"
    assert transpose_text("key: C\n| [C6/9] 1 - - - |\n", 2).endswith("[D6/9] 1 - - - |\n")
    assert [i["code"] for i in validate("title: x\nkey: C\n| [C6/9] 1 - - - |\n")["issues"]] == []


# -- 10. key detection uses flat-aware names / compares by pitch class
def test_detect_key_flat_keys_no_false_note():
    a = S.analyze(parse("title: x\nkey: Bb\n\n[V]\n| [Bb] 1 - - - | [Eb] 4 - - - | [F] 5 - - - | [Bb] 1 - - - |\n"))
    assert a["detected_keys"][0]["key"] == "Bb" and a["key_note"] is None
    a = S.analyze(parse("title: x\nkey: Ebm\n\n[V]\n| [Ebm] 1 - - - | [Abm] 4 - - - | [Bb] 5 - - - | [Ebm] 1 - - - |\n"))
    assert a["key_note"] is None
    a = S.analyze(parse("title: x\nkey: A#\n\n[V]\n| [Bb] 1 - - - | [Eb] 4 - - - | [F] 5 - - - | [Bb] 1 - - - |\n"))
    assert a["key_note"] is None


# -- 12. key spellings parse_key accepts are not "key_invalid"
def test_validate_key_spellings():
    from mst.validate import validate

    def codes(k):
        return [i["code"] for i in validate(f"key: {k}\ntitle: x\n| 1 2 3 4 |\n")["issues"]]
    for k in ("Cmajor", "CM", "Ebmajor", "Cmaj", "Amin", "Aminor", "F#m", "Bb"):
        assert "key_invalid" not in codes(k), k
    for k in ("H", "garbage", "A minor"):
        assert "key_invalid" in codes(k), k


# -- 17. round-trip: rest fermata, grace dot/articulation, section strum: comment
def test_roundtrip_rest_fermata_grace_and_strum_comment():
    from mst.serializer import serialize
    for t in ("| 1 2 0^ 0_ 0_ |\n", "| {g 5_.} 1 2 3 4 |\n", "| {g 5! 6_*} 1 2 3 4 |\n",
              "[Verse]\nstrum: D-DU-UDU  # main\n| 1 2 3 4 |\n"):
        assert serialize(parse(t)) == t


# -- 3. <8va> notes are written at sounding pitch
def test_ottava_not_added_to_playback():
    from mst.timeline import build_timeline
    tl = build_timeline(parse("key: C\n| <8va> 1' 1'+3' - - |\n"))
    assert [(n["midi"], n.get("stacked")) for pm in tl["played"] for n in pm["notes"]] == [(72, None), (72, [76])]


# -- 7b. ':|' without '|:' repeats from the section start; a '>>' copy with its own :| does not loop
def test_repeat_without_start_bar_and_ref_with_repeat_bars():
    from mst.timeline import build_timeline
    assert _order("[A]\n|: 1 - - - :|\n[B]\n| 2 - - - | 3 - - - :|\n") == [(0, 1), (0, 2), (1, 1), (2, 1), (1, 2), (2, 2)]
    assert _order("| 1 - - - || 2 - - - :|\n") == [(0, 1), (1, 1), (1, 2)]
    t = "[C]\n| 1 - - - | 2 - - - :|\n[V]\n| 5 - - - |\n>> C x2\n"
    assert _order(t) == [(0, 1), (1, 1), (0, 2), (1, 2), (2, 1), (3, 1), (4, 1), (3, 2), (4, 2), (5, 1), (6, 1), (5, 2), (6, 2)]
    assert [(x["name"], x["from"], x["to"]) for x in build_timeline(parse(t))["sections"]] == \
        [("C", 0, 3), ("V", 4, 4), ("C", 5, 8), ("C", 9, 12)]


# -- serializer: slur end stays where written; dangling '(' at a line end is kept
def test_slur_round_trip_positions():
    from mst.serializer import serialize
    for t in ["key: C\n| 1 - - ( 2 | 3 ) - - - |\n", "key: C\n| 1 ( 2 - - | 3 - ) 4 - |\n",
              "key: C\n| 1 2 3 4 ( |\n| 5 ) 6 7 1 |\n", "key: C\n| 1 2 3 4 (\n| 5 ) 6 7 1 |\n"]:
        assert serialize(parse(t)) == t
    s = parse("key: C\n| 1 2 3 4 ( |\n| 5 ) 6 7 1 |\n")
    n = s["sections"][0]["lines"][1]["measures"][0]["notes"][0]
    assert n.get("slurStart") and n.get("slurEnd")  # the slur still starts on the next line's first note


def test_line_strum_beats_section_arp():
    """Spec §7.4: a line strum:/arp: override wins over the section @attr and the header."""
    from mst.parser import parse
    from mst.timeline import build_timeline
    song = parse("key: C\n\n[V @arp=T121]\n| [C] 1 2 3 4 |\nstrum: DDDD\n| [G] 5 6 7 1 |\n")
    kinds = [{s["kind"] for s in pm["slots"]} for pm in build_timeline(song)["played"]]
    assert kinds[0] == {"strum"} and kinds[1] == {"pick"}
