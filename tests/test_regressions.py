"""Regression tests for confirmed core bugs (parser / theory / timeline / midi / subst / validate)."""
from mst import subst as S
from mst.parser import transpose_text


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
