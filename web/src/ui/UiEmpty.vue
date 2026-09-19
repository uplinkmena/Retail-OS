<template>
  <div class="ui-empty" role="status">
    <span class="ui-empty-mark" aria-hidden="true"><UiIcon :name="icon || 'box'" :size="22" /></span>
    <h3>{{ title }}</h3>
    <p v-if="text" class="t-2 sm">{{ text }}</p>
    <div v-if="$slots.default" class="ui-empty-action"><slot /></div>
  </div>
</template>
<script setup lang="ts">
import UiIcon from './UiIcon.vue';
defineProps<{ title: string; text?: string; icon?: string }>();
</script>
<style>
.ui-empty{display:flex;flex-direction:column;align-items:center;text-align:center;gap:6px;padding:40px 20px;max-width:460px;margin:0 auto}
.ui-empty h3{font-family:var(--display);font-size:17px;font-weight:600}
.ui-empty-mark{width:52px;height:52px;border-radius:50%;display:grid;place-items:center;background:var(--brand-soft);color:var(--brand-text);margin-bottom:8px}
.ui-empty-action{margin-top:10px}
</style>
