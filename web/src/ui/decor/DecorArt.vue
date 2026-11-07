<template>
  <!-- the trade's picture: its big thing on a disc of the store's colour, two smaller ones beside it, a little sparkle -->
  <svg class="decor-art" viewBox="0 0 360 210" aria-hidden="true" focusable="false">
    <circle class="da-b1" cx="236" cy="106" r="88" />
    <rect class="da-b2" x="46" y="60" width="112" height="112" rx="30" transform="rotate(-11 102 116)" />
    <circle class="da-ring" cx="236" cy="106" r="99" stroke-width="1.5" stroke-dasharray="2 8" stroke-linecap="round" />
    <g class="da-main" fill="none" stroke-width="0.9" stroke-linecap="round" stroke-linejoin="round" v-html="main"></g>
    <g class="da-two" fill="none" stroke-width="1.15" stroke-linecap="round" stroke-linejoin="round" v-html="two"></g>
    <g class="da-three" fill="none" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" v-html="three"></g>
    <g class="da-spark">
      <path d="M322 150l3 8l8 3l-8 3l-3 8l-3 -8l-8 -3l8 -3z" />
      <path d="M150 24l2 5l5 2l-5 2l-2 5l-2 -5l-5 -2l5 -2z" />
      <circle cx="40" cy="186" r="4" /><circle cx="334" cy="30" r="3" /><circle cx="178" cy="196" r="2.5" /><circle cx="22" cy="58" r="2.5" />
    </g>
  </svg>
</template>
<script setup lang="ts">
import { computed } from 'vue';
import { DECORS, type DecorKey } from './decors';
import { placed } from './paint';

const props = defineProps<{ decor: DecorKey | string }>();
const d = computed(() => DECORS[props.decor as DecorKey] || DECORS.shop);
const main = computed(() => placed(d.value.hero[0], 236, 106, 112));
const two = computed(() => placed(d.value.hero[1], 102, 116, 62, -8));
const three = computed(() => placed(d.value.hero[2], 318, 66, 46, 10));
</script>
