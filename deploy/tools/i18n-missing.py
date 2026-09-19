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
