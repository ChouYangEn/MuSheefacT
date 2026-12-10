"""Print what the Python parser reads from .mst files (for tests/js/reflow.js): per file, measures per melody line and
the note / syllable sequence with the line breaks taken out. Usage: python tests/js/reflow_py_sig.py FILE..."""
import json
import os
import sys

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..')))
from mst.parser import parse  # noqa: E402


def sig(path):
    with open(path, encoding='utf-8') as f:
        song = parse(f.read())
    lines, notes = [], []
    for sec in song['sections']:
        for line in sec['lines']:
            if line.get('type') != 'melody' or line.get('standalone'):
                continue
            lines.append(len(line['measures']))
            for m in line['measures']:
                notes.append('|')
                for n in m['notes']:
                    lyr = '/'.join((l or {}).get('text', '') for l in (n.get('lyric') or [])).rstrip('/')
                    notes.append(f"{n['kind']},{n.get('degree', '')},{n['ticks']},{1 if n.get('tie') else 0},{1 if n.get('tiedFrom') else 0},{lyr}")
    return {'lines': lines, 'notes': notes, 'warnings': len(song.get('warnings', []))}


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    print(json.dumps([sig(p) for p in sys.argv[1:]], ensure_ascii=False))
