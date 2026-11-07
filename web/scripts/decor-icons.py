#!/usr/bin/env python3
"""Writes web/src/ui/decor/icons.ts: the line drawings the decors use (web/src/ui/decor/decors.ts), paths only.

    python3 web/scripts/decor-icons.py <tabler-icons>/icons/outline

Most come from Tabler Icons (MIT), the outline set; the few Tabler lacks are drawn below in the same 24x24 line style.
Run it again after naming a new drawing in decors.ts.
"""
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
WEB = os.path.dirname(HERE)
DECORS = os.path.join(WEB, 'src', 'ui', 'decor', 'decors.ts')
OUT = os.path.join(WEB, 'src', 'ui', 'decor', 'icons.ts')

# drawn here: 24x24, stroke 2 in the original, round caps and joins, no fills (the same rules as the set)
OWN = {
    'dress': '<path d="M9.5 3l.6 4.2"/><path d="M14.5 3l-.6 4.2"/><path d="M10.1 7.2l-.6 3.8l-3.5 9h12l-3.5 -9l-.6 -3.8z"/><path d="M9.5 11h5"/>',
    'handbag': '<path d="M5.5 9h13l-1.2 10.2a1 1 0 0 1 -1 .8h-8.6a1 1 0 0 1 -1 -.8z"/><path d="M9 9v-1.5a3 3 0 0 1 6 0v1.5"/><path d="M9.5 13h5"/>',
    'mustache': '<path d="M12 13c-1.1 -2 -3.2 -2.9 -5 -2.3c-1.5 .5 -2.4 1.9 -4 2.1c1 1.6 3 2.5 5 2.3c1.7 -.2 3.1 -1 4 -2.1z"/><path d="M12 13c1.1 -2 3.2 -2.9 5 -2.3c1.5 .5 2.4 1.9 4 2.1c-1 1.6 -3 2.5 -5 2.3c-1.7 -.2 -3.1 -1 -4 -2.1z"/>',
    'comb': '<path d="M4 9a1 1 0 0 1 1 -1h14a1 1 0 0 1 1 1v3h-16z"/><path d="M6 12v6"/><path d="M9 12v6"/><path d="M12 12v6"/><path d="M15 12v6"/><path d="M18 12v6"/>',
    'wedding-rings': '<path d="M8.5 9.5l-1.5 -2l1 -1.5h2l1 1.5z"/><path d="M9 20a5 5 0 1 0 0 -10a5 5 0 0 0 0 10z"/><path d="M15 20a5 5 0 1 0 0 -10a5 5 0 0 0 0 10z"/>',
    'cupcake': '<path d="M7 13l1.4 7h7.2l1.4 -7"/><path d="M10.5 13l.3 7"/><path d="M13.5 13l-.3 7"/><path d="M6 13a2.5 2.5 0 0 1 1.5 -4.6a4.5 4.5 0 0 1 9 0a2.5 2.5 0 0 1 1.5 4.6z"/><path d="M12 4.5v-1.5"/>',
}

LICENSE = """MIT License

Copyright (c) 2020-2026 Paweł Kuna

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE."""


def names_used():
    src = open(DECORS, encoding='utf-8').read()
    out = []
    for block in re.findall(r"(?:motifs|hero): \[([^\]]*)\]", src):
        for n in re.findall(r"'([a-z0-9-]+)'", block):
            if n not in out:
                out.append(n)
    return out


def tabler_paths(folder, name):
    svg = open(os.path.join(folder, name + '.svg'), encoding='utf-8').read()
    body = svg[svg.index('>', svg.index('<svg')) + 1:svg.rindex('</svg>')]
    body = re.sub(r'<path stroke="none" d="M0 0h24v24H0z" fill="none"\s*/>', '', body)
    body = re.sub(r'\s+', ' ', body).strip()
    body = re.sub(r'\s*/>', '/>', body)
    body = body.replace('> <', '><')
    # a dot drawn filled takes the drawing's colour (currentColor); any colour of its own would not follow the decor
    if re.search(r'(fill|stroke)="(?!currentColor|none)', body):
        raise SystemExit(f'{name}: has its own colours, pick another')
    return body


def main():
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    folder = sys.argv[1]
    lines = []
    missing = []
    for n in names_used():
        if n in OWN:
            lines.append(f"  '{n}': '{OWN[n]}',")
        elif os.path.exists(os.path.join(folder, n + '.svg')):
            lines.append(f"  '{n}': '{tabler_paths(folder, n)}',")
        else:
            missing.append(n)
    if missing:
        raise SystemExit('not in the set and not drawn here: ' + ', '.join(missing))
    head = ('/**\n * The line drawings of the decors (web/src/ui/decor/decors.ts): inner SVG of a 24x24 icon, no colours of its own.\n'
            ' * A small dot may be filled with currentColor. Made by web/scripts/decor-icons.py; do not edit by hand. dress, handbag, mustache, comb, cupcake and wedding-rings are drawn there;\n'
            ' * every other one is from Tabler Icons (https://tabler.io/icons), the outline set, under this licence:\n *\n')
    head += '\n'.join(' * ' + l if l else ' *' for l in LICENSE.split('\n')) + '\n */\n'
    open(OUT, 'w', encoding='utf-8').write(head + 'export const ICONS: Record<string, string> = {\n' + '\n'.join(lines) + '\n};\n')
    print(f'{len(lines)} drawings -> {OUT}')


main()
