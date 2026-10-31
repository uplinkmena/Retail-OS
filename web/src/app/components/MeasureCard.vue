<template>
  <svg class="mc" :class="[size, { editable }]" viewBox="0 0 300 326" role="group" :aria-label="$t('كارت المقاس')">
    <!-- the mannequin: a quiet silhouette, so the measurements are the loud thing -->
    <g class="mc-body" aria-hidden="true">
      <circle cx="150" cy="26" r="16" />
      <path d="M138 42 L162 42 L162 56 C178 60 192 62 196 68 L190 110 C186 128 184 138 180 148 C184 164 190 176 188 190 L184 206 L182 310 L160 310 L154 214 L150 206 L146 214 L140 310 L118 310 L116 206 L112 190 C110 176 116 164 120 148 C116 138 114 128 110 110 L104 68 C108 62 122 60 138 56 Z" />
      <path d="M104 68 C92 70 82 80 80 96 L70 164 L86 168 L98 106 Z" /><path d="M196 68 C208 70 218 80 220 96 L230 164 L214 168 L202 106 Z" />
    </g>
    <g v-for="(m, i) in shown" :key="m.key" class="mc-pt" :class="{ filled: has(m.key), active: active === m.key, changed: !!diff?.[m.key] }">
      <!-- the line on the body, and the leader out to its tag -->
      <line class="mc-ln" :x1="G[m.key].l[0]" :y1="G[m.key].l[1]" :x2="G[m.key].l[2]" :y2="G[m.key].l[3]" />
      <circle class="mc-dot" :cx="G[m.key].l[0]" :cy="G[m.key].l[1]" r="2.5" /><circle class="mc-dot" :cx="G[m.key].l[2]" :cy="G[m.key].l[3]" r="2.5" />
      <line class="mc-ld" :x1="G[m.key].from[0]" :y1="G[m.key].from[1]" :x2="G[m.key].side === 'r' ? 238 : 62" :y2="G[m.key].y" />
      <!-- the tag: its number, and the size -->
      <g class="mc-tag" :transform="`translate(${G[m.key].side === 'r' ? 267 : 33} ${G[m.key].y})`" :role="editable ? 'button' : undefined" :tabindex="editable ? 0 : undefined"
        :aria-label="`${m.ar}: ${has(m.key) ? values?.[m.key] + ' ' + $t('سم') : $t('مش متسجل')}`" @click="editable && $emit('pick', m.key)" @keydown.enter.prevent="editable && $emit('pick', m.key)" @keydown.space.prevent="editable && $emit('pick', m.key)">
        <rect x="-28" y="-11" width="56" height="22" rx="11" class="mc-pill" />
        <circle cx="-17" cy="0" r="8" class="mc-n" /><text x="-17" y="3.6" text-anchor="middle" class="mc-nt">{{ index(m.key) }}</text>
        <text x="7" y="4" text-anchor="middle" class="mc-v">{{ has(m.key) ? fmt(values?.[m.key]) : '—' }}</text>
        <g v-if="diff?.[m.key]" class="mc-dg" :transform="`translate(${G[m.key].side === 'r' ? 12 : -12} -18)`" aria-hidden="true">
          <rect x="-16" y="-8" width="32" height="15" rx="7.5" class="mc-db" />
          <text x="0" y="3" text-anchor="middle" class="mc-d">{{ sign(diff[m.key]) }}</text>
        </g>
      </g>
    </g>
  </svg>
</template>
<script setup lang="ts">
import { computed } from 'vue';
import { MEASURES } from '../jobs';
/**
 * The tailor's one bold thing: the customer's measurements drawn on a mannequin, each one a numbered tag with its
 * size — filled as the numbers are typed, the point being typed lit up, the missing ones dashed, what changed since
 * last time marked. Only the points the garment needs are drawn. The same card is the print on the order.
 */
const p = withDefaults(defineProps<{ keys?: string[]; values?: Record<string, any> | null; diff?: Record<string, number> | null; active?: string | null; editable?: boolean; size?: 'sm' | 'md' | 'lg' }>(), { size: 'md', editable: false });
defineEmits<{ (e: 'pick', key: string): void }>();
/** Where each measurement is drawn: its line on the body, where its leader starts, which side its tag is on, and the tag's height. */
const G: Record<string, { l: number[]; from: number[]; side: 'l' | 'r'; y: number }> = {
  neck: { l: [138, 52, 162, 52], from: [162, 52], side: 'r', y: 52 },
  shoulder: { l: [104, 68, 196, 68], from: [104, 68], side: 'l', y: 68 },
  chest: { l: [110, 100, 190, 100], from: [190, 100], side: 'r', y: 100 },
  waist: { l: [120, 148, 180, 148], from: [120, 148], side: 'l', y: 148 },
  hips: { l: [112, 188, 188, 188], from: [188, 188], side: 'r', y: 188 },
  sleeve: { l: [198, 70, 226, 164], from: [221, 146], side: 'r', y: 146 },
  length: { l: [72, 68, 72, 218], from: [72, 218], side: 'l', y: 218 },
  rise: { l: [138, 150, 138, 208], from: [138, 184], side: 'l', y: 184 },
  thigh: { l: [152, 236, 184, 236], from: [184, 236], side: 'r', y: 236 },
  trouser_length: { l: [196, 150, 196, 310], from: [196, 272], side: 'r', y: 272 },
  bottom: { l: [158, 302, 178, 302], from: [178, 304], side: 'r', y: 304 },
};
const all = computed(() => MEASURES());
const shown = computed(() => all.value.filter((m) => !p.keys || p.keys.includes(m.key)));
const index = (k: string) => all.value.findIndex((m) => m.key === k) + 1;
const has = (k: string) => p.values?.[k] != null && p.values[k] !== '' && Number(p.values[k]) > 0;
/** «+2» / «−1.5» with a real minus sign, so it reads the same in Arabic and English. */
const sign = (d: number) => `${d > 0 ? '+' : '\u2212'}${Math.abs(d)}`;
const fmt = (v: any) => (Number.isInteger(Number(v)) ? String(Number(v)) : Number(v).toFixed(1));
</script>
<style>
.mc{display:block;width:100%;max-width:320px;height:auto;font-family:var(--font)}
.mc.sm{max-width:200px}.mc.lg{max-width:380px}
.mc-body circle,.mc-body path{fill:var(--tile-2);stroke:var(--line-strong);stroke-width:1.2;stroke-linejoin:round}
.mc-ln{stroke:var(--ink-3);stroke-width:2;stroke-dasharray:4 3;stroke-linecap:round}
.mc-ld{stroke:var(--line-strong);stroke-width:1;stroke-dasharray:2 3}
.mc-dot{fill:var(--ink-3)}
.mc-pill{fill:var(--tile);stroke:var(--line-strong);stroke-width:1;stroke-dasharray:3 2}
.mc-n{fill:var(--tile-3)}
.mc-nt{font-size:10px;font-weight:700;fill:var(--ink-2)}
.mc-v{font-size:13px;font-weight:700;fill:var(--ink-3);font-variant-numeric:tabular-nums}
.mc-db{fill:var(--warn-soft);stroke:var(--warn);stroke-width:1}
.mc-d{font-size:10px;font-weight:700;fill:var(--warn);direction:ltr;unicode-bidi:isolate;font-variant-numeric:tabular-nums}
.mc-pt.filled .mc-ln{stroke:var(--brand);stroke-dasharray:none}
.mc-pt.filled .mc-dot{fill:var(--brand)}
.mc-pt.filled .mc-ld{stroke:var(--brand);stroke-dasharray:none;opacity:.55}
.mc-pt.filled .mc-pill{stroke:var(--brand);stroke-dasharray:none}
.mc-pt.filled .mc-n{fill:var(--brand)}
.mc-pt.filled .mc-nt{fill:var(--brand-ink)}
.mc-pt.filled .mc-v{fill:var(--ink)}
.mc-pt.active .mc-ln{stroke:var(--brand-text);stroke-width:3.4}
.mc-pt.active .mc-pill{fill:var(--brand-soft);stroke:var(--brand-text);stroke-width:2;stroke-dasharray:none}
.mc-pt.changed .mc-pill{stroke:var(--warn)}
.mc.editable .mc-tag{cursor:pointer}
.mc-tag:focus-visible{outline:none}
.mc-tag:focus-visible .mc-pill{stroke:var(--brand-text);stroke-width:2.5;stroke-dasharray:none}
.mc.sm .mc-v{font-size:14px}
</style>
