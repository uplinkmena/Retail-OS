<template>
  <Teleport to="body">
    <Transition name="ui-fade">
      <div v-if="open" class="ui-overlay drawer" @click.self="$emit('close')">
        <Transition name="ui-slide" appear>
          <aside class="ui-drawer" :style="{ '--w': width || '520px' }" role="dialog" aria-modal="true" :aria-labelledby="id" ref="panel" @keydown.esc.stop="$emit('close')">
            <header class="ui-drawer-head">
              <div class="ui-drawer-title"><h2 :id="id">{{ title }}</h2><p v-if="subtitle" class="sm t-2">{{ subtitle }}</p></div>
              <button class="ui-x" type="button" :aria-label="$t('إغلاق')" @click="$emit('close')"><UiIcon name="close" :size="18" /></button>
            </header>
            <div class="ui-drawer-body"><slot /></div>
            <footer v-if="$slots.footer" class="ui-drawer-foot"><slot name="footer" /></footer>
          </aside>
        </Transition>
      </div>
    </Transition>
  </Teleport>
</template>
<script setup lang="ts">
import { ref, watch, nextTick } from 'vue';
import UiIcon from './UiIcon.vue';
import { useFocusTrap } from './focus';
const props = defineProps<{ open: boolean; title: string; subtitle?: string; width?: string }>();
defineEmits(['close']);
const id = `dr${Math.random().toString(36).slice(2, 7)}`;
const panel = ref<HTMLElement | null>(null);
const trap = useFocusTrap(panel);
watch(() => props.open, async (v) => { if (v) { await nextTick(); trap.activate(); } else trap.deactivate(); });
</script>
<style>
.ui-overlay{position:fixed;inset:0;background:var(--scrim);z-index:var(--z-drawer);display:flex}
.ui-overlay.drawer{justify-content:flex-start}
.ui-drawer{width:min(var(--w),100%);height:100%;background:var(--tile);border-inline-end:1px solid var(--line);box-shadow:var(--shadow-pop);display:flex;flex-direction:column}
.ui-drawer-head{position:sticky;top:0;z-index:1;background:var(--tile);display:flex;align-items:flex-start;justify-content:space-between;gap:12px;padding:16px 20px;border-bottom:1px solid var(--line)}
.ui-drawer-head h2{font-size:19px}
.ui-drawer-title{display:flex;flex-direction:column;gap:2px;min-width:0}
.ui-drawer-body{flex:1;overflow:auto;padding:20px}
.ui-drawer-foot{display:flex;gap:8px;padding:12px 20px;border-top:1px solid var(--line);background:var(--tile-2)}
.ui-x{width:36px;height:36px;display:grid;place-items:center;color:var(--ink-2);flex:none;border:1px solid transparent;border-radius:var(--r-2)}
.ui-x:hover{background:var(--tile-2);color:var(--ink)}
.ui-fade-enter-active,.ui-fade-leave-active{transition:opacity var(--t-base) var(--ease)}
.ui-fade-enter-from,.ui-fade-leave-to{opacity:0}
.ui-slide-enter-active{transition:transform var(--t-base) var(--ease)}
.ui-slide-leave-active{transition:transform var(--t-fast) var(--ease)}
.ui-slide-enter-from,.ui-slide-leave-to{transform:translateX(100%)}
[dir="ltr"] .ui-slide-enter-from,[dir="ltr"] .ui-slide-leave-to{transform:translateX(-100%)}
@media (max-width:640px){.ui-drawer{width:100%;border:0}}
</style>
