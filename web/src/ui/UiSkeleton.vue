<template>
  <div class="ui-skeleton" aria-busy="true" aria-live="polite">
    <span class="sr-only">{{ $t('جارٍ التحميل') }}</span>
    <div v-for="i in lines" :key="i" class="ui-skel-line" :style="{ width: i === lines && lines > 1 ? '60%' : width, height }"></div>
  </div>
</template>
<script setup lang="ts">
withDefaults(defineProps<{ lines?: number; height?: string; width?: string }>(), { lines: 3, height: '14px', width: '100%' });
</script>
<style>
.ui-skeleton{display:flex;flex-direction:column;gap:8px}
.ui-skel-line{background:var(--tile-3);animation:k-breathe 1.3s ease-in-out infinite alternate}
@keyframes k-breathe{from{opacity:.45}to{opacity:1}}
</style>
