<template>
  <component :is="to ? 'router-link' : 'button'" :to="to" :type="to ? undefined : type" class="ui-btn" :class="[variant, size, { loading, block, 'icon-only': !$slots.default }]" :disabled="disabled || loading" :aria-busy="loading || undefined" :aria-label="ariaLabel" @click="$emit('click', $event)">
    <UiIcon v-if="loading" name="spinner" class="spin" :size="size === 'sm' ? 14 : 16" />
    <UiIcon v-else-if="icon" :name="icon" :size="size === 'sm' ? 14 : 16" />
    <span v-if="$slots.default" class="ui-btn-label"><slot /></span>
  </component>
</template>
<script setup lang="ts">
import UiIcon from './UiIcon.vue';
withDefaults(defineProps<{ variant?: 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger' | 'accent'; size?: 'sm' | 'md'; loading?: boolean; disabled?: boolean; icon?: string; type?: 'button' | 'submit'; to?: string; block?: boolean; ariaLabel?: string }>(), { variant: 'secondary', size: 'md', type: 'button' });
defineEmits(['click']);
</script>
<style>
.ui-btn{border-radius:var(--r-2);display:inline-flex;align-items:center;justify-content:center;gap:8px;height:38px;padding:0 16px;border:1px solid transparent;font-weight:500;font-size:var(--fs-sm);line-height:1;white-space:nowrap;text-decoration:none!important;color:var(--ink);background:transparent;transition:background var(--t-fast) var(--ease),border-color var(--t-fast) var(--ease),color var(--t-fast) var(--ease)}
.ui-btn.sm{height:32px;padding:0 12px;font-size:var(--fs-caption);gap:6px}
.ui-btn.icon-only{width:38px;padding:0} .ui-btn.icon-only.sm{width:32px}
.ui-btn.block{width:100%}
.ui-btn.primary{background:var(--brand);border-color:var(--brand);color:var(--brand-ink);font-weight:600}
.ui-btn.primary:hover:not(:disabled){filter:brightness(1.08)}
.ui-btn.primary:active:not(:disabled){transform:translateY(1px)}
.ui-btn.accent{background:var(--ink);border-color:var(--ink);color:var(--on-ink)}
.ui-btn.accent:hover:not(:disabled){filter:brightness(1.08)}
.ui-btn.secondary{background:var(--tile);border-color:var(--line-strong)}
.ui-btn.secondary:hover:not(:disabled),.ui-btn.outline:hover:not(:disabled){border-color:var(--ink-3);background:var(--tile-2)}
.ui-btn.outline{border-color:var(--line-strong)}
.ui-btn.ghost{color:var(--ink-2)} .ui-btn.ghost:hover:not(:disabled){background:var(--tile-2);color:var(--ink)}
.ui-btn.danger{background:var(--tile);border-color:var(--line-strong);color:var(--bad)}
.ui-btn.danger:hover:not(:disabled){background:var(--bad);border-color:var(--bad);color:#fff}
.ui-btn:disabled{opacity:.5}
.ui-btn.loading{pointer-events:none}
</style>
