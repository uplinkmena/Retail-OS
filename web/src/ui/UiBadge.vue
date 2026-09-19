<template><span class="ui-badge" :class="tone"><span v-if="dot" class="ui-badge-dot" aria-hidden="true"></span><slot /></span></template>
<script setup lang="ts">
withDefaults(defineProps<{ tone?: 'neutral' | 'primary' | 'success' | 'warning' | 'danger' | 'info' | 'accent'; dot?: boolean }>(), { tone: 'neutral' });
</script>
<style>
.ui-badge{display:inline-flex;align-items:center;gap:6px;height:22px;padding:0 8px;font-size:var(--fs-caption);font-weight:500;line-height:1;white-space:nowrap;background:var(--tile-2);color:var(--ink-2);border:1px solid var(--line);border-radius:var(--r-pill)}
.ui-badge-dot{width:7px;height:7px;background:currentColor;flex:none;border-radius:50%}
.ui-badge.primary{background:var(--brand-soft);color:var(--brand-text);border-color:transparent}
.ui-badge.success{background:var(--ok-soft);color:var(--ok);border-color:transparent}
.ui-badge.warning{background:var(--warn-soft);color:var(--warn);border-color:transparent}
.ui-badge.danger{background:var(--bad-soft);color:var(--bad);border-color:transparent}
.ui-badge.info,.ui-badge.accent{background:var(--accent-soft);color:var(--accent-text);border-color:transparent}
</style>
