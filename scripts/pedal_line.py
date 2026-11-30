#!/usr/bin/env python3
"""Turn a MuseScore score's Ped. / * pedal marks into a pedal line.

Each pedal becomes a bracket: a straight hook where a run of pedalled bars
starts or ends, an angled hook where one pedal meets the next, which MuseScore
draws as a notch (MusicXML: <pedal type="change" line="yes">). Hand-placed
offsets on the old signs are dropped, so the line stays level.

Usage: pedal_line.py "path/to/Song Name.mscz"

The original is kept beside it as "Song Name.ped-signs.mscz". Export again
afterwards (export.sh) and Rescan in the app.
"""
import re
import shutil
import sys
import zipfile
from pathlib import Path

HOOK_90, HOOK_45 = 1, 2


def convert_staff(body: str) -> str:
    measures = list(re.finditer(r'<Measure\b.*?</Measure>', body, re.S))
    has = [bool(re.search(r'<Spanner type="Pedal">\s*<Pedal>', m.group(0))) for m in measures]
    out, last = [], 0
    for i, m in enumerate(measures):
        text = m.group(0)
        if has[i]:
            begin = HOOK_45 if i > 0 and has[i - 1] else HOOK_90
            end = HOOK_45 if i + 1 < len(measures) and has[i + 1] else HOOK_90

            def pedal(pm, begin=begin, end=end):
                p = pm.group(1)
                p = re.sub(r'\s*<lineVisible>0</lineVisible>', '', p)
                p = re.sub(r'\s*<Segment>.*?</Segment>', '', p, flags=re.S)
                p = re.sub(r'\s*<beginHookType>\d+</beginHookType>', '', p)
                p = re.sub(r'\s*<endHookType>\d+</endHookType>', '', p)
                return (f'<Pedal>\n              <beginHookType>{begin}</beginHookType>'
                        f'\n              <endHookType>{end}</endHookType>{p}</Pedal>')

            text = re.sub(r'<Pedal>(.*?)</Pedal>', pedal, text, flags=re.S)
        out.append(body[last:m.start()] + text)
        last = m.end()
    out.append(body[last:])
    return ''.join(out)


def main() -> None:
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    src = Path(sys.argv[1])
    backup = src.with_name(f'{src.stem}.ped-signs.mscz')
    if backup.exists():
        sys.exit(f'{backup} already exists: this score was converted before')
    with zipfile.ZipFile(src) as z:
        files = {n: z.read(n) for n in z.namelist()}
    name = next(n for n in files if n.endswith('.mscx'))
    mscx = files[name].decode('utf-8')
    if '<Spanner type="Pedal">' not in mscx:
        sys.exit('no pedal marks in this score')
    converted = re.sub(r'(<Staff id="\d+">\n)(.*?)(\n\s*</Staff>)',
                       lambda s: s.group(1) + convert_staff(s.group(2)) + s.group(3), mscx, flags=re.S)
    shutil.copy2(src, backup)
    with zipfile.ZipFile(src, 'w', zipfile.ZIP_DEFLATED) as z:
        for n, data in files.items():
            z.writestr(n, converted.encode('utf-8') if n == name else data)
    changes = converted.count(f'<beginHookType>{HOOK_45}<')
    starts = converted.count(f'<beginHookType>{HOOK_90}<')
    print(f'{starts} brackets, {changes} changes; original kept as {backup.name}')


if __name__ == '__main__':
    main()
