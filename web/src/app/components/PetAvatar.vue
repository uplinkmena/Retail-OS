<template>
  <span class="pa" :class="[size, { alert }]" :style="{ '--pa': hue }" :title="alert ? $t('فيه تنبيه على الحيوان ده') : undefined">
    <img v-if="src && !broken" :src="src" alt="" loading="lazy" @error="broken = true" />
    <span v-else class="pa-l" aria-hidden="true">{{ letter }}</span>
    <span v-if="alert" class="pa-dot" aria-hidden="true"></span>
  </span>
</template>
<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { SPECIES_HUE } from '../vet';
/** A pet's photo, or its first letter on its species' hue; a dot when the doctor must read a warning first. */
const props = withDefaults(defineProps<{ name: string; species?: string; src?: string | null; size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl'; alert?: boolean }>(), { size: 'md', species: 'other' });
const broken = ref(false);
watch(() => props.src, () => { broken.value = false; });
const hue = computed(() => SPECIES_HUE[props.species] || SPECIES_HUE.other);
const letter = computed(() => (props.name || '?').trim().charAt(0));
</script>
<style>
.pa{--pa:#6B665E;position:relative;flex:none;display:inline-grid;place-items:center;border-radius:30%;background:color-mix(in srgb,var(--pa) 16%,var(--tile));color:color-mix(in srgb,var(--pa) 85%,var(--ink));font-weight:700}
.pa img{width:100%;height:100%;border-radius:inherit;object-fit:cover}
.pa.xs{width:28px;height:28px;font-size:12px}
.pa.sm{width:36px;height:36px;font-size:14px}
.pa.md{width:48px;height:48px;font-size:18px}
.pa.lg{width:72px;height:72px;font-size:26px}
.pa.xl{width:112px;height:112px;font-size:40px;border-radius:28%}
.pa-dot{position:absolute;inset-block-start:-2px;inset-inline-end:-2px;width:12px;height:12px;border-radius:50%;background:var(--bad);box-shadow:0 0 0 2px var(--tile)}
.pa.lg .pa-dot,.pa.xl .pa-dot{width:18px;height:18px}
</style>
