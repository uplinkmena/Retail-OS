<template>
  <div class="ui-menu" ref="root">
    <div @click="toggle" @keydown.down.prevent="open = true"><slot name="trigger" :open="open" /></div>
    <Transition name="ui-fade">
      <div v-if="open" class="ui-menu-pop" :class="align" role="menu">
        <template v-for="(it, i) in items" :key="i">
          <hr v-if="it.sep" class="ui-menu-sep" />
          <button v-else type="button" role="menuitem" class="ui-menu-item" :class="{ danger: it.danger }" :disabled="it.disabled" @click="pick(it)"><UiIcon v-if="it.icon" :name="it.icon" :size="15" /><span>{{ it.label }}</span><span v-if="it.hint" class="ui-menu-hint">{{ it.hint }}</span></button>
        </template>
      </div>
    </Transition>
  </div>
</template>
<script setup lang="ts">
import { ref, onMounted, onUnmounted } from 'vue';
import UiIcon from './UiIcon.vue';
export type MenuItem = { label?: string; icon?: string; danger?: boolean; disabled?: boolean; hint?: string; sep?: boolean; action?: () => void };
withDefaults(defineProps<{ items: MenuItem[]; align?: 'start' | 'end' }>(), { align: 'start' });
const open = ref(false);
const root = ref<HTMLElement | null>(null);
function toggle() { open.value = !open.value; }
function pick(it: MenuItem) { open.value = false; it.action?.(); }
const onDoc = (e: MouseEvent) => { if (root.value && !root.value.contains(e.target as Node)) open.value = false; };
const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') open.value = false; };
onMounted(() => { document.addEventListener('click', onDoc); document.addEventListener('keydown', onKey); });
onUnmounted(() => { document.removeEventListener('click', onDoc); document.removeEventListener('keydown', onKey); });
</script>
<style>
.ui-menu{position:relative;display:inline-block}
.ui-menu-pop{position:absolute;top:calc(100% + 6px);min-width:220px;background:var(--tile);border:1px solid var(--line);border-radius:var(--r-2);box-shadow:var(--shadow-pop);padding:4px;z-index:var(--z-dropdown)}
.ui-menu-pop.start{inset-inline-start:0} .ui-menu-pop.end{inset-inline-end:0}
.ui-menu-item{display:flex;align-items:center;gap:10px;width:100%;padding:9px 12px;border-radius:calc(var(--r-2) - 2px);font-size:var(--fs-sm);color:var(--ink);text-align:start}
.ui-menu-item:hover:not(:disabled){background:var(--tile-2)}
.ui-menu-item:disabled{color:var(--ink-3)}
.ui-menu-item.danger{color:var(--bad)}
.ui-menu-hint{margin-inline-start:auto;color:var(--ink-3);font-size:var(--fs-caption)}
.ui-menu-sep{border:0;border-top:1px solid var(--line);margin:4px 0}
</style>
