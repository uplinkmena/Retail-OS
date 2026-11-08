<template>
  <figure class="cl-fig">
    <svg :viewBox="`-2 -2 ${w + 4} ${h + 4}`" class="cl-svg" role="img" :aria-label="$t('رسمة تقطيع اللوح {0}', [sheet.sheet])">
      <rect x="0" y="0" :width="w" :height="h" class="cl-sheet" />
      <g v-for="(p, i) in sheet.placed" :key="i">
        <rect :x="p.x" :y="p.y" :width="p.w" :height="p.h" class="cl-piece" :style="{ fill: colour(p.label) }" />
        <text :x="p.x + p.w / 2" :y="p.y + p.h / 2" class="cl-txt" :font-size="Math.max(5, Math.min(p.w, p.h) / 4.2)">{{ p.label }}</text>
        <text :x="p.x + p.w / 2" :y="p.y + p.h / 2 + Math.max(5, Math.min(p.w, p.h) / 4.2)" class="cl-dim" :font-size="Math.max(4, Math.min(p.w, p.h) / 6)">{{ fmt(p.w) }}×{{ fmt(p.h) }}</text>
      </g>
    </svg>
    <figcaption class="caption t-2">{{ $t('لوح {0}', [sheet.sheet]) }}، {{ $t('{0} قطعة', [sheet.placed.length]) }}</figcaption>
  </figure>
</template>
<script setup lang="ts">
/** One sheet as the saw sees it: each piece where it is cut, named and measured (centimetres). */
const props = defineProps<{ sheet: { sheet: number; placed: { label: string; x: number; y: number; w: number; h: number }[] }; w: number; h: number }>();
const PALETTE = ['#FDE68A', '#BFDBFE', '#BBF7D0', '#FBCFE8', '#DDD6FE', '#FED7AA', '#A5F3FC', '#E9D5FF'];
const names: string[] = [];
function colour(label: string) { let i = names.indexOf(label); if (i < 0) { names.push(label); i = names.length - 1; } return PALETTE[i % PALETTE.length]; }
const fmt = (n: number) => (Math.round(n * 10) / 10).toString();
void props;
</script>
<style>
.cl-fig{margin:0;display:flex;flex-direction:column;gap:6px;align-items:center}
.cl-svg{width:100%;max-width:260px;height:auto;background:#fff;border-radius:6px}
.cl-sheet{fill:#F5E9D6;stroke:#8A5A2B;stroke-width:1}
.cl-piece{stroke:#3F2A14;stroke-width:.6}
.cl-txt{text-anchor:middle;dominant-baseline:middle;fill:#1F1307;font-weight:700;font-family:var(--font)}
.cl-dim{text-anchor:middle;dominant-baseline:middle;fill:#4B3519;font-family:var(--mono, monospace)}
</style>
