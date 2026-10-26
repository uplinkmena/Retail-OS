<template>
  <article class="ls" :aria-label="$t('قايمة {0}', [title])">
    <header class="ls-head">
      <strong class="ls-school">{{ school }}</strong>
      <span class="ls-grade">{{ grade }}<template v-if="year"> — {{ year }}</template></span>
    </header>
    <ol class="ls-lines">
      <li v-for="(l, i) in lines" :key="l.id || i" class="ls-line" :class="[`s-${l.state}`, { off: selectable && !picked?.[i], opt: l.optional }]">
        <label v-if="selectable" class="ls-tick">
          <input type="checkbox" :checked="!!picked?.[i]" :disabled="!l.variant_id && !l.sub" @change="$emit('toggle', i)" />
          <span class="sr-only">{{ l.label }}</span>
        </label>
        <span v-else class="ls-mark" aria-hidden="true"><UiIcon :name="l.state === 'ok' ? 'check' : l.state === 'short' ? 'alert' : 'help'" :size="14" /></span>
        <span class="ls-text">
          <span class="ls-label">{{ l.label }}<span v-if="l.optional" class="ls-opt">{{ $t('اختياري') }}</span></span>
          <span v-if="l.sub" class="ls-item ls-sub">{{ $t('بداله: {0}', [l.sub.name]) }}</span>
          <span v-else-if="l.item_name && l.item_name !== l.label" class="ls-item">{{ l.item_name }}</span>
          <span v-if="l.note" class="ls-item">{{ l.note }}</span>
        </span>
        <span class="ls-qty">× {{ fmtNum(l.qty) }}</span>
        <span class="ls-state">
          <template v-if="l.state === 'short'"><span class="ls-short">{{ showStock && l.free != null ? $t('ناقص — موجود {0}', [fmtNum(Math.max(0, l.free))]) : $t('ناقص') }}</span></template>
          <template v-else-if="l.state === 'unmapped'"><span class="ls-none">{{ $t('مش متحدد') }}</span></template>
        </span>
        <span class="ls-price">{{ l.line != null ? fmtNum(l.line) : '—' }}</span>
        <span v-if="$slots.action" class="ls-act"><slot name="action" :line="l" :index="i" /></span>
      </li>
    </ol>
    <footer class="ls-foot"><slot name="foot" /></footer>
  </article>
</template>
<script setup lang="ts">
import { computed } from 'vue';
import { UiIcon, fmtNum } from '../../ui';
/**
 * «ورقة القايمة»: a school list drawn as the notebook page the parent is holding — faint blue rules, the red
 * margin line, one line per thing the school asked for, its price on the right, and «ناقص» in words when the
 * shelf cannot answer it. The same page at the counter, on the order, and in the parent's app.
 */
const props = defineProps<{ school: string; grade: string; year?: string | null; lines: any[]; selectable?: boolean; picked?: boolean[]; showStock?: boolean }>();
defineEmits<{ (e: 'toggle', i: number): void }>();
const title = computed(() => `${props.school} — ${props.grade}`);
</script>
<style>
.ls{--rule:color-mix(in srgb,#2F6FB0 22%,transparent);--margin:color-mix(in srgb,#C2410C 60%,transparent);--row:46px;position:relative;border-radius:var(--r-2);border:1px solid var(--line);
  background-color:color-mix(in srgb,#FFFDF5 70%,var(--tile));overflow:hidden}
:root[data-theme="dark"] .ls{background-color:var(--tile);--rule:color-mix(in srgb,#6FA8DC 18%,transparent);--margin:color-mix(in srgb,#F08A70 45%,transparent)}
.ls::before{content:'';position:absolute;inset-block:0;inset-inline-start:52px;width:2px;background:var(--margin);pointer-events:none}
.ls-head{display:flex;align-items:baseline;gap:12px;flex-wrap:wrap;min-height:64px;padding:18px 18px 10px 18px;padding-inline-start:68px;border-bottom:2px solid var(--rule)}
.ls-school{font-family:var(--display);font-size:var(--fs-h3)}
.ls-grade{font-size:var(--fs-body);color:var(--ink-2)}
.ls-lines{list-style:none;margin:0;padding:0;counter-reset:ln}
.ls-line{display:grid;grid-template-columns:52px minmax(0,1fr) 56px auto 84px auto;gap:10px;align-items:center;min-height:var(--row);padding-inline-end:16px;border-bottom:1px solid var(--rule)}
.ls-tick,.ls-mark{display:grid;place-items:center;height:100%}
.ls-tick input{width:20px;height:20px;accent-color:var(--brand)}
.ls-mark{color:var(--ok)}
.ls-line.s-short .ls-mark{color:var(--bad)}
.ls-line.s-unmapped .ls-mark{color:var(--ink-3)}
.ls-text{display:flex;flex-direction:column;padding-inline-start:10px;min-width:0;padding-block:6px}
.ls-label{font-size:var(--fs-body);line-height:1.4}
.ls-item{font-size:12px;color:var(--ink-3)}
.ls-sub{color:var(--brand-text, var(--brand))}
.ls-opt{margin-inline-start:8px;font-size:11px;color:var(--ink-3);border:1px solid var(--line);border-radius:var(--r-pill);padding:0 6px}
.ls-qty{font-size:var(--fs-sm);color:var(--ink-2);font-variant-numeric:tabular-nums}
.ls-state{font-size:12px;font-weight:600;white-space:nowrap}
.ls-short{color:var(--bad)}
.ls-none{color:var(--ink-3);font-weight:400}
.ls-price{text-align:end;font-variant-numeric:tabular-nums;font-size:var(--fs-body)}
.ls-line.off .ls-text,.ls-line.off .ls-price,.ls-line.off .ls-qty{opacity:.45;text-decoration:line-through}
.ls-line.opt .ls-label{color:var(--ink-2)}
.ls-act{display:flex;gap:4px}
.ls-foot{padding:14px 16px 16px;padding-inline-start:68px}
.ls-foot:empty{display:none}
@media (max-width:640px){
  .ls::before{inset-inline-start:40px}
  .ls-head{padding-inline-start:52px}
  .ls-line{grid-template-columns:40px minmax(0,1fr) auto 64px;grid-template-areas:'tick text qty price' 'tick text state act'}
  .ls-tick,.ls-mark{grid-area:tick}.ls-text{grid-area:text}.ls-qty{grid-area:qty}.ls-price{grid-area:price}.ls-state{grid-area:state;text-align:end}.ls-act{grid-area:act}
  .ls-foot{padding-inline-start:52px}
}
@media print{.ls{border:0}.ls::before{background:#d33}}
</style>
