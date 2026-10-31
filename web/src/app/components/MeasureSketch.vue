<template>
  <svg class="msk" :class="size" :viewBox="`0 0 ${W} ${H}`" role="img" :aria-label="label" shape-rendering="geometricPrecision">
    <defs>
      <pattern :id="`msk-h-${uid}`" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="6" class="msk-hatch" /></pattern>
    </defs>
    <template v-if="!known">
      <rect :x="ox" :y="oy" :width="rw" :height="rh" class="msk-ghost" rx="2" />
      <text :x="ox + rw / 2" :y="oy + rh / 2 + 5" class="msk-q" text-anchor="middle">{{ $t('المقاس؟') }}</text>
    </template>
    <template v-else>
      <!-- the box: a front and the depth behind it -->
      <template v-if="kind === 'box'">
        <path :d="`M${ox + dz} ${oy - dz} h${rw} v${rh} l${-dz} ${dz} v${-rh} z`" class="msk-side" />
        <path :d="`M${ox} ${oy} l${dz} ${-dz} h${rw} l${-dz} ${dz} z`" class="msk-side" />
      </template>
      <rect :x="ox" :y="oy" :width="rw" :height="rh" class="msk-frame" />
      <!-- a banner or a sign: the sheet, its safe area, and the crop marks at its corners -->
      <template v-if="kind === 'banner'">
        <rect :x="ox + f" :y="oy + f" :width="rw - 2 * f" :height="rh - 2 * f" class="msk-safe" />
        <path :d="`M${ox - 7} ${oy} h5 M${ox} ${oy - 7} v5 M${ox + rw + 2} ${oy} h5 M${ox + rw} ${oy - 7} v5 M${ox - 7} ${oy + rh} h5 M${ox} ${oy + rh + 2} v5 M${ox + rw + 2} ${oy + rh} h5 M${ox + rw} ${oy + rh + 2} v5`" class="msk-crop" />
      </template>
      <!-- the opening: its leaves, the one that does not move hatched -->
      <template v-if="kind === 'opening'">
        <rect :x="ox + f" :y="oy + f" :width="rw - 2 * f" :height="rh - 2 * f" class="msk-inner" />
        <template v-for="i in div" :key="i">
          <line v-if="i > 1" :x1="ox + f + ((rw - 2 * f) * (i - 1)) / div" :y1="oy + f" :x2="ox + f + ((rw - 2 * f) * (i - 1)) / div" :y2="oy + rh - f" class="msk-mullion" />
          <rect v-if="fixedPart && i === 1" :x="ox + f + 1" :y="oy + f + 1" :width="(rw - 2 * f) / div - 2" :height="rh - 2 * f - 2" :fill="`url(#msk-h-${uid})`" stroke="none" />
          <path v-else-if="div > 1 && rw > 60" :d="arrow(i)" class="msk-arrow" />
        </template>
      </template>
      <!-- dimension lines, the way they are drawn on paper -->
      <g class="msk-dim">
        <line :x1="ox" :y1="oy + rh + 10" :x2="ox + rw" :y2="oy + rh + 10" marker-start="none" />
        <path :d="`M${ox} ${oy + rh + 10} l5 -3 v6 z M${ox + rw} ${oy + rh + 10} l-5 -3 v6 z`" class="msk-tip" />
        <line :x1="ox" :y1="oy + rh + 4" :x2="ox" :y2="oy + rh + 16" /><line :x1="ox + rw" :y1="oy + rh + 4" :x2="ox + rw" :y2="oy + rh + 16" />
        <text :x="ox + rw / 2" :y="oy + rh + 24" text-anchor="middle" class="msk-t">{{ fmt(width) }}</text>
        <template v-if="kind !== 'none' && pricing !== 'metre'">
          <line :x1="ox - 12" :y1="oy" :x2="ox - 12" :y2="oy + rh" />
          <path :d="`M${ox - 12} ${oy} l-3 5 h6 z M${ox - 12} ${oy + rh} l-3 -5 h6 z`" class="msk-tip" />
          <line :x1="ox - 6" :y1="oy" :x2="ox - 18" :y2="oy" /><line :x1="ox - 6" :y1="oy + rh" :x2="ox - 18" :y2="oy + rh" />
          <text :x="ox - 18" :y="oy + rh / 2 + 4" text-anchor="end" class="msk-t">{{ fmt(height) }}</text>
        </template>
      </g>
      <g v-if="centre"><rect :x="ox + rw / 2 - cw / 2" :y="oy + rh / 2 - 8" :width="cw" height="16" rx="3" class="msk-cbg" /><text :x="ox + rw / 2" :y="oy + rh / 2 + 4" text-anchor="middle" class="msk-c">{{ centre }}</text></g>
    </template>
  </svg>
</template>
<script setup lang="ts">
import { computed } from 'vue';
import { t } from '../../i18n';
/**
 * The craftsman's sketch of one line: the opening (or box) drawn to its true proportions, the width under it and
 * the height beside it with their arrows, the leaves and the fixed part, and the area in the middle. It redraws as
 * the numbers are typed. The workshop's one bold thing; everything around it stays quiet.
 */
const p = withDefaults(defineProps<{ kind?: 'opening' | 'box' | 'banner' | 'none'; pricing?: string; width?: any; height?: any; depth?: any; divisions?: number; fixedPart?: boolean; measure?: any; size?: 'sm' | 'md' | 'lg' }>(),
  { kind: 'opening', pricing: 'm2', divisions: 1, fixedPart: false, size: 'md' });
let seq = 0;
const uid = ++seq + Math.floor(Math.random() * 1e6);
const box = computed(() => (p.size === 'sm' ? { w: 120, h: 86 } : p.size === 'lg' ? { w: 300, h: 220 } : { w: 200, h: 150 }));
const W = computed(() => box.value.w); const H = computed(() => box.value.h);
const width = computed(() => Number(p.width) || 0);
const height = computed(() => (p.pricing === 'metre' ? Math.max(20, width.value * 0.18) : Number(p.height) || 0));
const known = computed(() => width.value > 0 && (p.pricing === 'metre' || height.value > 0));
const div = computed(() => Math.min(6, Math.max(1, Number(p.divisions) || 1)));
const dz = computed(() => (p.kind === 'box' ? Math.round(box.value.w * 0.07) : 0));
const pad = computed(() => ({ l: p.size === 'sm' ? 36 : 44, r: 8 + dz.value, t: 8 + dz.value, b: 30 }));
const avail = computed(() => ({ w: W.value - pad.value.l - pad.value.r, h: H.value - pad.value.t - pad.value.b }));
const rw = computed(() => { if (!known.value) return avail.value.w * 0.7; const s = Math.min(avail.value.w / width.value, avail.value.h / height.value); return Math.max(36, width.value * s); });
const rh = computed(() => { if (!known.value) return avail.value.h * 0.7; const s = Math.min(avail.value.w / width.value, avail.value.h / height.value); return Math.max(14, height.value * s); });
const ox = computed(() => pad.value.l + (avail.value.w - rw.value) / 2);
const oy = computed(() => pad.value.t + (avail.value.h - rh.value) / 2);
const f = computed(() => Math.max(3, Math.min(rw.value, rh.value) * 0.07));
const fmt = (n: number) => (n ? t('{0} سم', [Number.isInteger(n) ? n : n.toFixed(1)]) : '');
const centre = computed(() => { if (!known.value) return ''; const m = Number(p.measure) || 0; if (p.pricing === 'm2' && m && rw.value > 50) return t('{0} م²', [m.toFixed(2)]); if (p.pricing === 'metre' && m) return t('{0} م', [m.toFixed(2)]); return ''; });
const cw = computed(() => Math.min(rw.value - 6, centre.value.length * (p.size === 'sm' ? 5.6 : 7) + 10));
const label = computed(() => (known.value ? t('رسمة {0} في {1} سم', [width.value, height.value]) : t('رسمة من غير مقاس')));
/** A small two-headed arrow on a moving leaf. */
function arrow(i: number) {
  const lw = (rw.value - 2 * f.value) / div.value; const cx = ox.value + f.value + lw * (i - 0.5); const cy = oy.value + rh.value * 0.78; const a = Math.min(10, lw * 0.3);
  return `M${cx - a} ${cy} h${2 * a} M${cx - a} ${cy} l4 -3 M${cx - a} ${cy} l4 3 M${cx + a} ${cy} l-4 -3 M${cx + a} ${cy} l-4 3`;
}
</script>
<style>
.msk{display:block;width:200px;height:150px;flex:none;color:var(--ink);font-family:var(--font)}
.msk.sm{width:120px;height:86px}
.msk.lg{width:100%;max-width:300px;height:auto;aspect-ratio:300/220}
.msk-frame{fill:var(--tile-2);stroke:currentColor;stroke-width:2}
.msk-inner{fill:color-mix(in srgb,var(--brand) 10%,var(--tile));stroke:currentColor;stroke-width:1}
.msk-safe{fill:none;stroke:var(--ink-3);stroke-width:1;stroke-dasharray:3 3}
.msk-crop{fill:none;stroke:currentColor;stroke-width:1.2}
.msk-mullion{stroke:currentColor;stroke-width:1.5}
.msk-side{fill:var(--tile-3);stroke:currentColor;stroke-width:1;stroke-linejoin:round}
.msk-hatch{stroke:var(--ink-3);stroke-width:1}
.msk-arrow{fill:none;stroke:var(--ink-2);stroke-width:1.2;stroke-linecap:round}
.msk-ghost{fill:none;stroke:var(--line-strong);stroke-width:1.5;stroke-dasharray:5 4}
.msk-q{font-size:12px;fill:var(--ink-3)}
.msk-dim line{stroke:var(--ink-3);stroke-width:1}
.msk-tip{fill:var(--ink-3)}
.msk-t{font-size:10px;fill:var(--ink-2);font-variant-numeric:tabular-nums}
.msk.lg .msk-t{font-size:11px}
.msk-c{font-size:12px;font-weight:700;fill:var(--ink)}
.msk-cbg{fill:var(--tile);opacity:.92}
.msk.sm .msk-c{font-size:10px}
.msk.sm .msk-t{font-size:8px}
</style>
