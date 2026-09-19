<template>
  <ol class="ui-timeline">
    <li v-for="(it, i) in items" :key="i" class="ui-tl-item">
      <span class="ui-tl-dot" :class="it.tone || 'neutral'" aria-hidden="true"></span>
      <div class="ui-tl-body">
        <div class="ui-tl-title">{{ it.title }}</div>
        <div v-if="it.text" class="sm t-2">{{ it.text }}</div>
        <time class="caption t-3 num" :datetime="it.at">{{ fmtRel(it.at) }}</time>
      </div>
    </li>
    <li v-if="!items.length" class="ui-tl-empty t-3 sm">{{ $t('لا نشاط بعد.') }}</li>
  </ol>
</template>
<script setup lang="ts">
import { fmtRel } from './fmt';
defineProps<{ items: { at: string; title: string; text?: string; tone?: 'neutral' | 'success' | 'warning' | 'danger' | 'primary' }[] }>();
</script>
<style>
.ui-timeline{list-style:none;margin:0;padding:0;display:flex;flex-direction:column}
.ui-tl-item{position:relative;display:flex;gap:14px;padding:0 0 16px}
.ui-tl-item::before{content:"";position:absolute;top:16px;bottom:0;inset-inline-start:4px;width:1px;background:var(--line-strong)}
.ui-tl-item:last-child::before{display:none}
.ui-tl-dot{flex:none;width:9px;height:9px;margin-top:7px;background:var(--ink-3);border-radius:50%}
.ui-tl-dot.success{background:var(--ok)} .ui-tl-dot.warning{background:var(--warn)} .ui-tl-dot.danger{background:var(--bad)} .ui-tl-dot.primary{background:var(--brand)}
.ui-tl-body{display:flex;flex-direction:column;gap:2px;min-width:0}
.ui-tl-title{font-size:var(--fs-sm);font-weight:500;font-family:var(--mono);direction:ltr;text-align:start}
[dir="rtl"] .ui-tl-title{text-align:right}
.ui-tl-empty{padding:8px 0}
</style>
