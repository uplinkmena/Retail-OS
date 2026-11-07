<template>
  <div class="ui-tabs" role="tablist">
    <button v-for="(t, i) in tabs" :key="t.key" :ref="(el) => (refs[i] = el as HTMLElement)" role="tab" type="button" class="ui-tab" :class="{ on: modelValue === t.key }" :aria-selected="modelValue === t.key" :tabindex="modelValue === t.key ? 0 : -1" @click="$emit('update:modelValue', t.key)" @keydown.left.prevent="move(i, 1)" @keydown.right.prevent="move(i, -1)">
      {{ t.label }}<span v-if="t.count !== undefined" class="ui-tab-count num">{{ t.count }}</span>
    </button>
  </div>
</template>
<script setup lang="ts">
import { nextTick, onMounted, watch } from 'vue';
import { isRtl } from '../i18n';
const props = defineProps<{ tabs: { key: string; label: string; count?: number }[]; modelValue: string }>();
const emit = defineEmits(['update:modelValue']);
const refs: HTMLElement[] = [];
// a long row scrolls with no scrollbar showing: the open tab is brought into view, never left half hidden at the edge
function reveal() {
  const el = refs[props.tabs.findIndex((t) => t.key === props.modelValue)];
  el?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
}
onMounted(() => nextTick(reveal));
watch(() => props.modelValue, () => nextTick(reveal));
function move(i: number, d: number) {
  const step = isRtl.value ? d : -d;
  const n = (i + step + props.tabs.length) % props.tabs.length;
  emit('update:modelValue', props.tabs[n].key);
  nextTick(() => refs[n]?.focus());
}
</script>
<style>
.ui-tabs{display:flex;gap:0;border-bottom:1px solid var(--line);overflow-x:auto;scrollbar-width:none}
.ui-tabs::-webkit-scrollbar{display:none}
.ui-tab{display:inline-flex;align-items:center;gap:8px;padding:10px 16px;color:var(--ink-2);font-weight:500;font-size:var(--fs-sm);white-space:nowrap;border-bottom:3px solid transparent;margin-bottom:-1px;transition:color var(--t-fast)}
.ui-tab:hover{color:var(--ink)}
.ui-tab.on{color:var(--ink);border-bottom-color:var(--brand)}
.ui-tab-count{font-size:11px;background:var(--tile-2);border:1px solid var(--line);padding:0 7px;line-height:18px;color:var(--ink-2);border-radius:var(--r-pill)}
.ui-tab.on .ui-tab-count{background:var(--brand);border-color:var(--brand);color:var(--brand-ink)}
</style>
