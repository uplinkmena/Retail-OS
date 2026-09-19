<template>
  <label class="ui-switch" :class="{ disabled }">
    <input type="checkbox" role="switch" :checked="modelValue" :disabled="disabled" :aria-checked="modelValue" @change="$emit('update:modelValue', ($event.target as HTMLInputElement).checked)" />
    <span class="track" aria-hidden="true"><span class="thumb"></span></span>
    <span class="ui-switch-text"><span class="ui-switch-label">{{ label }}</span><span v-if="hint" class="ui-switch-hint">{{ hint }}</span></span>
  </label>
</template>
<script setup lang="ts">
defineProps<{ modelValue?: boolean; label: string; hint?: string; disabled?: boolean }>();
defineEmits(['update:modelValue']);
</script>
<style>
.ui-switch{display:flex;align-items:flex-start;gap:12px;cursor:pointer;font-size:var(--fs-sm);line-height:var(--lh-sm)}
.ui-switch.disabled{opacity:.5;cursor:not-allowed}
.ui-switch input{position:absolute;opacity:0;width:0;height:0}
.ui-switch .track{flex:none;width:38px;height:22px;background:var(--tile-3);border:1.5px solid var(--line-strong);border-radius:999px;position:relative;margin-top:1px;transition:background var(--t-fast),border-color var(--t-fast)}
.ui-switch .thumb{position:absolute;top:2px;inset-inline-start:2px;width:15px;height:15px;border-radius:50%;background:var(--tile);box-shadow:0 1px 2px rgba(0,0,0,.25);transition:transform var(--t-base) var(--ease),background var(--t-fast)}
.ui-switch input:checked + .track{background:var(--brand);border-color:var(--brand)}
.ui-switch input:checked + .track .thumb{background:#fff;transform:translateX(-16px)}
[dir="ltr"] .ui-switch input:checked + .track .thumb{transform:translateX(16px)}
.ui-switch input:focus-visible + .track{outline:2px solid var(--focus);outline-offset:2px}
.ui-switch-text{display:flex;flex-direction:column}
.ui-switch-hint{color:var(--ink-3);font-size:var(--fs-caption);line-height:var(--lh-caption)}
</style>
