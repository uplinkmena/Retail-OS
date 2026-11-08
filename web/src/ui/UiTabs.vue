<template>
  <div class="ui-tabs-bar">
    <!-- a row too long for the screen scrolls; an arrow at each end that has more says so, and moves it (a tab was cut at 1366 px) -->
    <button v-if="more.start" type="button" class="ui-tabs-more start" tabindex="-1" :title="$t('التبويبات اللي قبل')" :aria-label="$t('التبويبات اللي قبل')" @click="slide(-1)"><UiIcon :name="isRtl ? 'chevron-right' : 'chevron-left'" :size="18" /></button>
    <div ref="row" class="ui-tabs" role="tablist" @scroll.passive="measure">
      <button v-for="(t, i) in tabs" :key="t.key" :ref="(el) => (refs[i] = el as HTMLElement)" role="tab" type="button" class="ui-tab" :class="{ on: modelValue === t.key }" :aria-selected="modelValue === t.key" :tabindex="modelValue === t.key ? 0 : -1" @click="$emit('update:modelValue', t.key)" @keydown.left.prevent="move(i, 1)" @keydown.right.prevent="move(i, -1)">
        {{ t.label }}<span v-if="t.count !== undefined" class="ui-tab-count num">{{ t.count }}</span>
      </button>
    </div>
    <button v-if="more.end" type="button" class="ui-tabs-more end" tabindex="-1" :title="$t('باقي التبويبات')" :aria-label="$t('باقي التبويبات')" @click="slide(1)"><UiIcon :name="isRtl ? 'chevron-left' : 'chevron-right'" :size="18" /></button>
  </div>
</template>
<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { isRtl } from '../i18n';
import UiIcon from './UiIcon.vue';
const props = defineProps<{ tabs: { key: string; label: string; count?: number }[]; modelValue: string }>();
const emit = defineEmits(['update:modelValue']);
const refs: HTMLElement[] = [];
const row = ref<HTMLElement | null>(null);
const more = reactive({ start: false, end: false });
// a long row scrolls with no scrollbar showing: the open tab is brought into view, never left half hidden at the edge
function reveal() {
  const el = refs[props.tabs.findIndex((t) => t.key === props.modelValue)];
  const box = row.value;
  if (!el || !box) return;
  el.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  // never under an end's arrow: a row that scrolls keeps the open tab clear of both ends (a tab was left half under the arrow)
  if (box.scrollWidth - box.clientWidth > 2) {
    const a = box.getBoundingClientRect(), b = el.getBoundingClientRect(), pad = 44;
    if (b.left < a.left + pad) box.scrollBy({ left: b.left - (a.left + pad) });
    else if (b.right > a.right - pad) box.scrollBy({ left: b.right - (a.right - pad) });
  }
}
/** Which ends still hide tabs. An RTL row scrolls to negative positions, so only the distance from the start counts. */
function measure() {
  const el = row.value;
  if (!el) return;
  const max = el.scrollWidth - el.clientWidth;
  const at = Math.abs(el.scrollLeft);
  more.start = max > 2 && at > 2;
  more.end = max > 2 && at < max - 2;
}
/** One arrow press moves the row most of its own width, toward the end (1) or back toward the start (-1). */
function slide(toward: 1 | -1) {
  const el = row.value;
  if (!el) return;
  el.scrollBy({ left: toward * (isRtl.value ? -1 : 1) * Math.max(160, el.clientWidth * 0.6), behavior: 'smooth' });
}
let watcher: ResizeObserver | null = null;
onMounted(() => {
  nextTick(() => { reveal(); measure(); });
  if (typeof ResizeObserver !== 'undefined' && row.value) { watcher = new ResizeObserver(measure); watcher.observe(row.value); }
});
onBeforeUnmount(() => watcher?.disconnect());
watch(() => props.modelValue, () => nextTick(() => { reveal(); measure(); }));
watch(() => props.tabs.map((t) => t.label).join('|'), () => nextTick(measure));
function move(i: number, d: number) {
  const step = isRtl.value ? d : -d;
  const n = (i + step + props.tabs.length) % props.tabs.length;
  emit('update:modelValue', props.tabs[n].key);
  nextTick(() => refs[n]?.focus());
}
</script>
<style>
.ui-tabs-bar{position:relative;min-width:0}
.ui-tabs{display:flex;gap:0;border-bottom:1px solid var(--line);overflow-x:auto;scrollbar-width:none}
.ui-tabs::-webkit-scrollbar{display:none}
.ui-tab{display:inline-flex;align-items:center;gap:8px;padding:10px 16px;color:var(--ink-2);font-weight:500;font-size:var(--fs-sm);white-space:nowrap;border-bottom:3px solid transparent;margin-bottom:-1px;transition:color var(--t-fast)}
.ui-tab:hover{color:var(--ink)}
.ui-tab.on{color:var(--ink);border-bottom-color:var(--brand)}
.ui-tab-count{font-size:11px;background:var(--tile-2);border:1px solid var(--line);padding:0 7px;line-height:18px;color:var(--ink-2);border-radius:var(--r-pill)}
.ui-tab.on .ui-tab-count{background:var(--brand);border-color:var(--brand);color:var(--brand-ink)}
.ui-tabs-more{position:absolute;top:0;bottom:1px;z-index:1;width:40px;display:grid;place-items:center;padding:0;border:0;background:var(--tile);color:var(--ink);cursor:pointer;box-shadow:0 0 12px 6px var(--tile)}
.ui-tabs-more:hover{color:var(--brand)}
.ui-tabs-more.start{inset-inline-start:0}
.ui-tabs-more.end{inset-inline-end:0}
</style>
