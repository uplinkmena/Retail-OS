<template>
  <!-- a decor in miniature, in its own fixed colours so it reads the same whatever look the page is in -->
  <span class="decor-sw" aria-hidden="true" :style="vars"><i class="sw-side"></i><i class="sw-card"></i><i class="sw-card"></i><b class="sw-btn"></b></span>
</template>
<script setup lang="ts">
import { computed } from 'vue';
import { DECORS, type DecorKey } from './decors';
import { swatch } from './paint';

const props = defineProps<{ decor: DecorKey | string }>();
const vars = computed(() => {
  const s = swatch((props.decor as DecorKey) in DECORS ? (props.decor as DecorKey) : 'shop');
  return { '--sw-ground': s.ground, '--sw-tile': s.tile, '--sw-side': s.side, '--sw-brand': s.brand, '--sw-band': s.band, '--sw-floor': s.floor, '--sw-wash': s.wash };
});
</script>
<style>
.decor-sw{position:relative;display:block;width:100%;height:84px;border-radius:var(--r-2);overflow:hidden;
  background:var(--sw-floor) 0 0/144px 144px,radial-gradient(130px 90px at 70% 0,var(--sw-wash),transparent 72%),var(--sw-ground)}
.decor-sw .sw-side{position:absolute;inset-block:0;inset-inline-start:0;width:22%;background:var(--sw-side)}
.decor-sw .sw-side::before{content:"";position:absolute;inset:0 0 auto;height:4px;background:var(--sw-band)}
.decor-sw .sw-card{position:absolute;inset-inline-start:29%;width:34%;height:24px;border-radius:5px;background:var(--sw-tile);box-shadow:0 1px 3px rgba(0,0,0,.1)}
.decor-sw .sw-card:nth-child(2){top:11px}
.decor-sw .sw-card:nth-child(3){top:43px;width:24%}
.decor-sw .sw-btn{position:absolute;inset-inline-end:9px;bottom:10px;width:28%;height:16px;border-radius:5px;background:var(--sw-brand)}
</style>
