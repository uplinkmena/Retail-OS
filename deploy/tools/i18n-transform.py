#!/usr/bin/env python3
"""Wrap Arabic UI strings in t()/$t() across web/src with a real tag/text tokenizer. Idempotent. Writes locales/keys.json."""
import re, os, json, sys
ROOT = sys.argv[1] if len(sys.argv) > 1 else 'web/src'
AR = re.compile(r'[؀-ۿ]')
keys = set()
def esc(s): return s.replace('\\', '\\\\').replace("'", "\\'")
def key(s):
    k = s.strip(); keys.add(k); return k

def transform_expr(expr, tfn):
    """JS expression/script text: template literals and single-quoted literals containing Arabic -> tfn(...)."""
    def tl_sub(m):
        body = m.group(1)
        if not AR.search(body) or '\n' in body or '\\' in body: return m.group(0)  # skip code samples
        if body.count('{') != body.count('}'): return m.group(0)  # nested template literal: leave as is
        exprs = []
        def ph(mm): exprs.append(mm.group(1)); return '{' + str(len(exprs) - 1) + '}'
        text = re.sub(r'\$\{([^{}]*)\}', ph, body)
        args = f", [{', '.join(exprs)}]" if exprs else ''
        return f"{tfn}('{esc(key(text))}'{args})"
    expr = re.sub(r'`((?:[^`\\]|\\.)*)`', tl_sub, expr)
    out = []; i = 0
    for m in re.finditer(r"'((?:[^'\\]|\\.)*)'", expr):
        val = m.group(1)
        out.append(expr[i:m.start()])
        before = expr[max(0, m.start() - 3):m.start()]
        if AR.search(val) and not (before.endswith('t(') or before.endswith('tr(')) and not (m.start() > 0 and re.match(r'[\w$]', expr[m.start() - 1])):
            out.append(f"{tfn}('{esc(key(val.replace(chr(92) + chr(39), chr(39))))}')")
        else:
            out.append(m.group(0))
        i = m.end()
    out.append(expr[i:])
    return ''.join(out)

PLAIN_ATTRS = ['label','hint','placeholder','title','description','subtitle','empty-title','empty-text','aria-label','text','context','alt','caption','unit','confirm-label','cancel-label']
def transform_tag(tag):
    if tag.startswith('</') or tag.startswith('<!'): return tag
    def plain_sub(m):
        name, val = m.group(1), m.group(2)
        if not AR.search(val): return m.group(0)
        return f' :{name}="$t(\'{esc(key(val))}\')"'
    tag = re.sub(r'\s(' + '|'.join(re.escape(a) for a in PLAIN_ATTRS) + r')="([^"]*)"', plain_sub, tag)
    def bound_sub(m):
        return f'{m.group(1)}="{transform_expr(m.group(2), "$t")}"'
    tag = re.sub(r'((?:^|\s)(?::[\w.\-\[\]]+|@[\w.\-]+|v-[\w:.\-]+))="([^"]*)"', bound_sub, tag)
    return tag

def transform_text(text):
    parts = re.split(r'(\{\{[\s\S]*?\}\})', text)
    out = []
    for p in parts:
        if p.startswith('{{'):
            out.append('{{' + transform_expr(p[2:-2], '$t') + '}}')
        elif AR.search(p):
            lead = re.match(r'^\s*', p).group(0); trail = re.search(r'\s*$', p).group(0)
            out.append(f"{lead}{{{{ $t('{esc(key(p.strip()))}') }}}}{trail}")
        else:
            out.append(p)
    return ''.join(out)

def transform_template(tpl):
    out = []; i = 0; n = len(tpl)
    while i < n:
        if tpl.startswith('<!--', i):
            j = tpl.find('-->', i); j = n if j < 0 else j + 3; out.append(tpl[i:j]); i = j; continue
        if tpl[i] == '<':
            j = i + 1; qch = None
            while j < n:
                c = tpl[j]
                if qch:
                    if c == qch: qch = None
                elif c in '"\'': qch = c
                elif c == '>': break
                j += 1
            tag = tpl[i:j + 1]
            out.append(transform_tag(tag)); i = j + 1
            if re.match(r'<pre[\s>]', tag):
                k = tpl.find('</pre>', i); k = n if k < 0 else k
                out.append(tpl[i:k]); i = k
            continue
        j = tpl.find('<', i); j = n if j < 0 else j
        out.append(transform_text(tpl[i:j])); i = j
    return ''.join(out)

changed = 0
for dp, _, files in os.walk(ROOT):
    for f in sorted(files):
        p = os.path.join(dp, f)
        if not (f.endswith('.vue') or f.endswith('.ts')): continue
        if f == 'i18n.ts' or os.sep + 'locales' + os.sep in p: continue
        src = open(p, encoding='utf-8').read()
        if not AR.search(src): continue
        orig = src
        rel = os.path.relpath(os.path.join(ROOT, 'i18n'), dp).replace(os.sep, '/')
        if not rel.startswith('.'): rel = './' + rel
        if f.endswith('.vue'):
            m = re.search(r'<template>([\s\S]*?)\n</template>', src)
            if m: src = src[:m.start(1)] + transform_template(m.group(1)) + src[m.end(1):]
            ms = re.search(r'<script setup lang="ts">([\s\S]*?)</script>', src)
            if ms and AR.search(ms.group(1)):
                body = transform_expr(ms.group(1), 'tr')
                if "tr('" in body and 'i18n' not in body:
                    body = f"\nimport {{ t as tr }} from '{rel}';" + body
                src = src[:ms.start(1)] + body + src[ms.end(1):]
        else:
            src = transform_expr(src, 'tr')
            if "tr('" in src and 'i18n' not in src: src = f"import {{ t as tr }} from '{rel}';\n" + src
        if src != orig:
            open(p, 'w', encoding='utf-8').write(src); changed += 1
json.dump(sorted(keys), open(os.path.join(ROOT, 'locales', 'keys.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=0)
print(f'files changed: {changed}, keys: {len(keys)}')
