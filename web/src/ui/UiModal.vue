<template>
  <Teleport to="body">
    <Transition name="ui-fade">
      <div v-if="open" class="ui-overlay modal" :class="{ above }" @click.self="!locked && $emit('close')">
        <div class="ui-modal" :class="size" role="dialog" aria-modal="true" :aria-labelledby="id" ref="panel" @keydown.esc.stop="!locked && $emit('close')">
          <header class="ui-modal-head"><h2 :id="id">{{ title }}</h2><button v-if="!locked" class="ui-x" type="button" :aria-label="$t('إغلاق')" @click="$emit('close')"><UiIcon name="close" :size="18" /></button></header>
          <div class="ui-modal-body"><slot /></div>
          <footer v-if="$slots.footer" class="ui-modal-foot"><slot name="footer" /></footer>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>
<script setup lang="ts">
import { ref, watch, nextTick } from 'vue';
import UiIcon from './UiIcon.vue';
import { useFocusTrap } from './focus';
/** above: a question asked from inside another dialog (confirm / prompt) shows over it, whatever was opened first */
const props = withDefaults(defineProps<{ open: boolean; title: string; size?: 'sm' | 'md' | 'lg'; locked?: boolean; above?: boolean }>(), { size: 'md' });
defineEmits(['close']);
const id = `md${Math.random().toString(36).slice(2, 7)}`;
const panel = ref<HTMLElement | null>(null);
const trap = useFocusTrap(panel);
watch(() => props.open, async (v) => { if (v) { await nextTick(); trap.activate(); } else trap.deactivate(); });
</script>
<style>
.ui-overlay.modal{align-items:center;justify-content:center;padding:16px;z-index:var(--z-modal)}
.ui-overlay.modal.above{z-index:calc(var(--z-modal) + 6)}
.ui-modal{width:100%;background:var(--tile);border:1px solid var(--line);border-radius:var(--r-3);box-shadow:var(--shadow-pop);display:flex;flex-direction:column;max-height:calc(100vh - 32px);overflow:hidden;animation:k-settle .16s var(--ease) both}
.ui-modal.sm{max-width:440px} .ui-modal.md{max-width:600px} .ui-modal.lg{max-width:780px}
.ui-modal-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px 20px;border-bottom:1px solid var(--line)}
.ui-modal-head h2{font-size:19px}
.ui-modal-body{padding:20px;overflow:auto}
.ui-modal-foot{display:flex;gap:8px;padding:12px 20px;border-top:1px solid var(--line);background:var(--tile-2)}
@media (max-width:640px){.ui-overlay.modal{align-items:flex-end;padding:0}.ui-modal{max-height:92vh;border-inline:0;border-bottom:0;box-shadow:none;border-radius:var(--r-3) var(--r-3) 0 0}}
</style>
