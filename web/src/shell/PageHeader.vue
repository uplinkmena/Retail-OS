<template>
  <header class="page-head">
    <div class="page-head-text">
      <div class="page-head-title"><h1>{{ title }}</h1><slot name="status" /></div>
      <p v-if="description" class="page-head-desc">{{ description }}</p>
    </div>
    <div v-if="$slots.actions" class="page-head-actions"><slot name="actions" /></div>
  </header>
</template>
<script setup lang="ts">
defineProps<{ title: string; description?: string; crumbs?: { label: string; to?: string }[] }>();
</script>
<style>
.page-head{display:flex;align-items:flex-end;justify-content:space-between;gap:16px;flex-wrap:wrap;padding-bottom:16px;margin-bottom:18px;border-bottom:1px solid var(--line)}
.page-head-text{display:flex;flex-direction:column;gap:4px;min-width:0;max-width:78ch}
.page-head-title{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.page-head-desc{color:var(--ink-2);font-size:var(--fs-sm);line-height:var(--lh-sm)}
.page-head-actions{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
@media (max-width:640px){.page-head-actions{width:100%}.page-head-actions .ui-btn.primary{flex:1}}
</style>
