#!/usr/bin/env python3
"""List Arabic keys used via $t('…')/tr('…')/t('…') in web/src that have no English entry in locales/en.ts."""
import re, os, json, sys
ROOT='web/src'; AR=re.compile(r'[؀-ۿ]')
used=set()
for dp,_,fs in os.walk(ROOT):
    for f in fs:
        if not f.endswith(('.vue','.ts')) or 'locales' in dp: continue
        s=open(os.path.join(dp,f),encoding='utf-8').read()
        for m in re.finditer(r"(?:\$t|\btr|\bt)\('((?:[^'\\]|\\.)*)'", s):
            k=m.group(1).replace("\\'","'")
            if AR.search(k): used.add(k)
en=open(ROOT+'/locales/en.ts',encoding='utf-8').read()
present=set(json.loads('"'+m.group(1)+'"') for m in re.finditer(r'^"((?:[^"\\]|\\.)*)":', en, re.M))
missing=sorted(k for k in used if k not in present and k.replace('\\n','\n') not in present)
print(len(missing)); [print(k) for k in missing]

# An English line that carries an unescaped quote is a syntax error vite only finds at build time, and by
# then it is a failed deploy rather than a typo. Four quotes per line: key open/close, value open/close.
bad=[(i,l[:100]) for i,l in enumerate(en.split('\n'),1)
     if l.startswith('"') and len([m.start() for m in re.finditer(r'(?<!\\\\)"', l)])!=4]
if bad:
    print(f'\n{len(bad)} malformed line(s) in en.ts — these break the build:')
    for i,l in bad: print(f'  {i}: {l}')
    sys.exit(1)
