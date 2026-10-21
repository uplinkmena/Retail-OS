<template>
  <img v-if="brand.logo_url" :src="brand.logo_url" :alt="decorative ? '' : brand.name" class="brand-mark is-img" :style="box" />
  <span v-else class="brand-mark" :style="box" aria-hidden="true"><UiIcon name="cart" :size="Math.round(size / 2)" /></span>
</template>
<script setup lang="ts">
import { computed } from 'vue';
import { UiIcon } from '../ui';
import { brand } from '../brand';
/** The platform's logo, or the built-in cart tile when none is set. */
const props = withDefaults(defineProps<{ size?: number; decorative?: boolean }>(), { size: 36, decorative: true });
const box = computed(() => ({ width: `${props.size}px`, height: `${props.size}px` }));
</script>
<style>
.brand-mark{flex:none;border-radius:var(--r-2);display:inline-grid;place-items:center;background:var(--brand);color:var(--brand-ink)}
.brand-mark.is-img{background:#fff;object-fit:contain;box-shadow:0 0 0 1px var(--line)}
</style>
