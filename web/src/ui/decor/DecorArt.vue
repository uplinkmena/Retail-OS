<template>
  <!-- the trade's picture: its own goods heaped on a disc of the store's colour (the roastery's paper cone of seeds, with nuts
       spilled in front); the line drawings stand in while the pictures load, or where a decor has none -->
  <svg class="decor-art" viewBox="0 0 360 210" aria-hidden="true" focusable="false">
    <circle class="da-b1" cx="236" cy="106" r="88" />
    <rect class="da-b2" x="46" y="60" width="112" height="112" rx="30" transform="rotate(-11 102 116)" />
    <circle class="da-ring" cx="236" cy="106" r="99" stroke-width="1.5" stroke-dasharray="2 8" stroke-linecap="round" />
    <g v-if="art" class="da-goods" v-html="goods"></g>
    <template v-else>
      <g class="da-main" fill="none" stroke-width="0.9" stroke-linecap="round" stroke-linejoin="round" v-html="main"></g>
      <g class="da-two" fill="none" stroke-width="1.15" stroke-linecap="round" stroke-linejoin="round" v-html="two"></g>
      <g class="da-three" fill="none" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" v-html="three"></g>
    </template>
    <g class="da-spark">
      <path d="M322 150l3 8l8 3l-8 3l-3 8l-3 -8l-8 -3l8 -3z" />
      <path d="M150 24l2 5l5 2l-5 2l-2 5l-2 -5l-5 -2l5 -2z" />
      <circle cx="334" cy="30" r="3" /><circle cx="22" cy="58" r="2.5" />
    </g>
  </svg>
</template>
<script setup lang="ts">
import { computed } from 'vue';
import { DECORS, type DecorKey } from './decors';
import { placed } from './paint';
import { useArt } from './art';

const props = defineProps<{ decor: DecorKey | string }>();
const d = computed(() => DECORS[props.decor as DecorKey] || DECORS.shop);
const art = useArt(() => d.value.key);
const main = computed(() => placed(d.value.hero[0], 236, 106, 112));
const two = computed(() => placed(d.value.hero[1], 102, 116, 62, -8));
const three = computed(() => placed(d.value.hero[2], 318, 66, 46, 10));

let n = 0;
const uid = `da${++n}${Math.random().toString(36).slice(2, 6)}`;
/** one picture, centred on (cx, cy), `size` px, turned `turn` degrees */
function put(name: string, cx: number, cy: number, size: number, turn = 0): string {
  const inner = art.value?.items[name];
  if (!inner) return '';
  const x = cx - size / 2, y = cy - size / 2;
  return `<g transform="rotate(${turn} ${cx} ${cy})"><svg x="${x}" y="${y}" width="${size}" height="${size}" viewBox="0 0 32 32" overflow="visible">${inner}</svg></g>`;
}
/** where the small goods fall: in front of the heap and around it, as if poured out (centre x, centre y, size, turn) */
const SPILL: [number, number, number, number][] = [[164, 184, 36, -18], [300, 186, 32, 24], [44, 176, 32, 30], [342, 132, 28, -26], [206, 196, 26, 66], [118, 40, 26, -40]];
const goods = computed(() => {
  const a = art.value;
  if (!a) return '';
  const h = a.hero;
  return `<defs><filter id="${uid}-soft" x="-40%" y="-200%" width="180%" height="500%"><feGaussianBlur stdDeviation="5"/></filter></defs>`
    + `<ellipse cx="236" cy="183" rx="64" ry="8" class="da-floor" filter="url(#${uid}-soft)"/>`
    + `<ellipse cx="102" cy="164" rx="40" ry="6" class="da-floor" filter="url(#${uid}-soft)"/>`
    + put(h.two, 102, 116, 94, -9)
    + put(h.main, 236, 102, 158)
    + put(h.three, 318, 62, 66, 11)
    + h.scatter.slice(0, SPILL.length).map((name, i) => put(name, ...SPILL[i])).join('');
});
</script>
