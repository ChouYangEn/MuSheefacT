"""MST format grammar constants (syntax vocabulary of docs/MST-SPEC.md, not musical knowledge)."""
from __future__ import annotations

import re

Q = 48  # ticks per quarter note

HEADER_KEYS_V1 = frozenset([
    "title", "subtitle", "key", "time", "tempo", "mood", "composer", "lyricist", "arranger", "scripture",
    "copyright", "source", "capo", "chord", "lang", "album", "strum", "arp", "ccli",
])
HEADER_KEYS_V2 = frozenset([
    "mst", "id", "views", "instrument", "tuning", "capo-mode", "swing", "transpose-display", "tags",
])
HEADER_KEYS = HEADER_KEYS_V1 | HEADER_KEYS_V2
LINE_OVERRIDE_KEYS = frozenset(["strum", "arp"])
SECTION_ATTRS = frozenset(["key", "time", "tempo", "strum", "arp", "capo", "view", "swing"])
INT_ATTRS = frozenset(["tempo", "capo"])
FLOAT_ATTRS = frozenset(["swing"])
RAW_LINE_NAMES = ("drum", "uke")
SUB_MELODY_NAMES = ("rh", "lh", "bass")
VOICE_NAMES = tuple(f"v{i}" for i in range(2, 10))
VIEWS = ("staff", "jianpu", "chart", "arp", "piano", "tab", "pianofull", "bass")

ARTIC = {"!": "staccato", "*": "accent", "^": "fermata"}
ARTIC_CHAR = {v: k for k, v in ARTIC.items()}
DYNAMICS = frozenset(["ppp", "pp", "p", "mp", "mf", "f", "ff", "fff", "sfz", "fp", "cresc", "cresc.", "dim", "dim.", "decresc"])
STRUCTURE_DIRS = frozenset([
    "Fine", "D.S.", "D.C.", "D.S. al Fine", "D.S. al Coda", "D.C. al Fine", "D.C. al Coda",
    "To Coda", "Coda", "Segno", "To Chorus",
])
TAB_TECH = "hpbv/\\"

# token regexes (shared by parser / serializer / subst text edits)
BAR_RE = re.compile(r"^(:\|:|:\||\|:|\|\||\|\]|\|)")
TUPLET_RE = re.compile(r"^\{\s*(\d+)(?::(\d+))?")
GRACE_RE = re.compile(r"^\{\s*g(?=[\s}]|$)")
RAW_BREAK = re.compile(r"[\s\[\]<>(){}|]")
PITCH = r"[#b]?[0-7](?:'+|,+)?"
NOTE_RE = re.compile(r"^([#b]?)([0-7])('+|,+)?(_*)(\.*)([!*^]*)(~?)$")
STACK_RE = re.compile(r"^(" + PITCH + r"(?:\+" + PITCH + r")+)(_*)(\.*)([!*^]*)(~?)$")
PITCH_RE = re.compile(r"^([#b]?)([0-7])('+|,+)?$")
EXT_RE = re.compile(r"^-(~?)$")
SLASH_RE = re.compile(r"^/(_*)(\.*)(~?)$")
X_RE = re.compile(r"^[xX](_*)(\.*)$")
TAB_RE = re.compile(r"^((?:\d+:\d+|[xX]:\d+)(?:\+(?:\d+:\d+|[xX]:\d+))*)(_*)(\.*)([hpbv/\\]*)(~?)$")
TAB_REST_RE = re.compile(r"^[0rR](_*)(\.*)$")
VOLTA_RE = re.compile(r"^(\d\.)+$")
OTTAVA_RE = re.compile(r"^8v([ab])(?:\s*(end))?$", re.I)
TIMESIG_RE = re.compile(r"^(\d+)\s*/\s*(\d+)$")
TEMPO_DIR_RE = re.compile(r"^=\s*(\d+)$")
COMMENT_RE = re.compile(r"(^|\s)#(?=\s|\?|$)")
# `# ✓` locks a line, `# ✓ 1 3` measures 1 and 3; free text may follow (`# ✓ 1  @src image=1`, `# ✓  note`).
# Group 2 = measure numbers ('' = whole line), group 3 = the rest. Same pattern as static/js/parser.js LOCK_RE.
LOCK_RE = re.compile(r"^(✓|✔|ok|done|確認|已確認)(?![A-Za-z_])\s*((?:\d[\d,]*(?:[\s,]+\d[\d,]*)*(?=\s|$))?)(.*)$", re.I)
TAG_RE = re.compile(r"@(src|ai)((?:\s+[\w.-]+=\S+)*)")

CJK_CLASS = "⺀-⿟　-〿㐀-䶿一-鿿豈-﫿＀-￯"
CJK_RE = re.compile(f"[{CJK_CLASS}]")
PUNCT_RE = re.compile(r"^[，。、！？；：,.!?;:…「」『』()（）～~\-—–\"'’”]+$")
OPEN_RE = re.compile(r"[(（「『“‘\[]")
FW_PUNCT_RE = re.compile("[　-〿＀-￯]")
FW_ALNUM_RE = re.compile("[０-９Ａ-Ｚａ-ｚ]")
