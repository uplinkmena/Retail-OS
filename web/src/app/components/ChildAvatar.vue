<template>
  <span class="ch-av" :class="[size, { alert: alert }]" :style="color ? { '--ch': color } : {}">
    <img v-if="src && !broken" :src="src" alt="" loading="lazy" @error="broken = true" />
    <span v-else aria-hidden="true">{{ letters }}</span>
    <span v-if="alert" class="ch-av-dot" :title="$t('حساسية شديدة')"><span class="sr-only">{{ $t('حساسية شديدة') }}</span></span>
  </span>
</template>
<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { initials } from '../nursery';
/** A child's face, or their initials on their room's colour; a red dot when an allergy is severe. */
const props = withDefaults(defineProps<{ name: string; src?: string | null; color?: string | null; size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl'; alert?: boolean }>(), { size: 'md' });
const broken = ref(false);
watch(() => props.src, () => { broken.value = false; });
const letters = computed(() => initials(props.name));
</script>
<style>
.ch-av{--ch:var(--brand);position:relative;flex:none;display:inline-grid;place-items:center;border-radius:50%;background:color-mix(in srgb,var(--ch) 18%,var(--tile));color:color-mix(in srgb,var(--ch) 80%,var(--ink));font-weight:700;overflow:visible;box-shadow:0 0 0 2px color-mix(in srgb,var(--ch) 45%,transparent)}
.ch-av img{width:100%;height:100%;border-radius:50%;object-fit:cover}
.ch-av.xs{width:28px;height:28px;font-size:11px}
.ch-av.sm{width:36px;height:36px;font-size:13px}
.ch-av.md{width:48px;height:48px;font-size:16px}
.ch-av.lg{width:72px;height:72px;font-size:24px}
.ch-av.xl{width:104px;height:104px;font-size:34px}
.ch-av-dot{position:absolute;inset-block-start:-1px;inset-inline-end:-1px;width:12px;height:12px;border-radius:50%;background:var(--bad);box-shadow:0 0 0 2px var(--tile)}
.ch-av.lg .ch-av-dot,.ch-av.xl .ch-av-dot{width:18px;height:18px}
</style>
