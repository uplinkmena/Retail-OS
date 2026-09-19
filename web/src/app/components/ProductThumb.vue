<template>
  <span class="pthumb" :class="[size, { empty: !src }]" :style="!src ? { '--tone': tone } : undefined">
    <img v-if="src" :src="src" :alt="name" loading="lazy" decoding="async" @error="broken = true" v-show="!broken" />
    <span v-if="!src || broken" aria-hidden="true">{{ initial }}</span>
  </span>
</template>
<script setup lang="ts">
import { computed, ref } from 'vue';
/** Product photo with a calm lettered fallback, so a missing photo never looks like a broken page. */
const props = withDefaults(defineProps<{ src?: string | null; name: string; size?: 'sm' | 'md' | 'lg' }>(), { size: 'md' });
const broken = ref(false);
const initial = computed(() => (props.name || '?').trim().charAt(0));
const TONES = ['#E9E2D3', '#DCE5EF', '#EEDFD1', '#DEE8DB', '#E7E1EE', '#F0E6C8'];
const tone = computed(() => { let h = 0; for (const ch of props.name || '') h = (h * 31 + ch.charCodeAt(0)) >>> 0; return TONES[h % TONES.length]; });
</script>
<style>
.pthumb{display:grid;place-items:center;overflow:hidden;flex:none;background:var(--tile-2);border-radius:var(--r-2);color:#6B665E;font-weight:700}
.pthumb img{width:100%;height:100%;object-fit:cover}
.pthumb.empty{background:var(--tone)}
.pthumb.sm{width:40px;height:40px;font-size:16px;border-radius:var(--r-1)}
.pthumb.md{width:64px;height:64px;font-size:24px}
.pthumb.lg{width:100%;aspect-ratio:1/1;font-size:48px;border-radius:var(--r-2)}
:root[data-theme="dark"] .pthumb.empty{filter:brightness(.55) saturate(.8);color:#1B1A17}
</style>
