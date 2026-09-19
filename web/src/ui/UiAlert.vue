<template>
  <div class="ui-alert" :class="tone" :role="tone === 'danger' ? 'alert' : 'status'">
    <UiIcon :name="tone === 'danger' || tone === 'warning' ? 'alert' : tone === 'success' ? 'check' : 'info'" :size="16" class="ui-alert-icon" />
    <div class="ui-alert-body"><strong v-if="title">{{ title }}</strong><div><slot /></div></div>
    <button v-if="dismissible" class="ui-alert-x" :aria-label="$t('إغلاق')" @click="$emit('dismiss')"><UiIcon name="close" :size="14" /></button>
  </div>
</template>
<script setup lang="ts">
import UiIcon from './UiIcon.vue';
withDefaults(defineProps<{ tone?: 'info' | 'success' | 'warning' | 'danger' | 'neutral'; title?: string; dismissible?: boolean }>(), { tone: 'info' });
defineEmits(['dismiss']);
</script>
<style>
.ui-alert{display:flex;gap:10px;align-items:flex-start;padding:12px 14px;border:1px solid var(--line);border-radius:var(--r-2);background:var(--tile-2);font-size:var(--fs-sm);line-height:var(--lh-sm);color:var(--ink)}
.ui-alert-icon{margin-top:2px;flex:none}
.ui-alert-body{flex:1;display:flex;flex-direction:column;gap:2px;min-width:0}
.ui-alert-body strong{font-weight:600}
.ui-alert.info{border-color:var(--accent);background:var(--accent-soft)} .ui-alert.info .ui-alert-icon{color:var(--accent-text)}
.ui-alert.success{border-color:var(--ok);background:var(--ok-soft)} .ui-alert.success .ui-alert-icon{color:var(--ok)}
.ui-alert.warning{border-color:var(--warn);background:var(--warn-soft)} .ui-alert.warning .ui-alert-icon{color:var(--warn)}
.ui-alert.danger{border-color:var(--bad);background:var(--bad-soft)} .ui-alert.danger .ui-alert-icon{color:var(--bad)}
.ui-alert-x{color:var(--ink-2);width:26px;height:26px;display:grid;place-items:center} .ui-alert-x:hover{color:var(--ink)}
</style>
