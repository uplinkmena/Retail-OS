<template>
  <div class="ui-copy" :class="{ block }">
    <code class="ui-copy-value ltr truncate" :title="value">{{ display || value }}</code>
    <button type="button" class="ui-copy-btn" :aria-label="copied ? $t('تم النسخ') : $t('نسخ')" @click="copy"><UiIcon :name="copied ? 'check' : 'copy'" :size="14" /><span v-if="block">{{ copied ? $t('تم النسخ') : $t('نسخ') }}</span></button>
  </div>
</template>
<script setup lang="ts">
import { ref } from 'vue';
import UiIcon from './UiIcon.vue';
const props = defineProps<{ value: string; display?: string; block?: boolean }>();
const copied = ref(false);
async function copy() {
  try { await navigator.clipboard.writeText(props.value); } catch { const ta = document.createElement('textarea'); ta.value = props.value; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove(); }
  copied.value = true; setTimeout(() => (copied.value = false), 1600);
}
</script>
<style>
.ui-copy{display:inline-flex;align-items:center;gap:6px;max-width:100%;min-width:0}
.ui-copy.block{display:flex;padding:8px 10px;border:1px solid var(--line-strong);border-radius:var(--r-2);background:var(--tile-2)}
.ui-copy-value{font-family:var(--mono);font-size:12.5px;color:var(--ink);min-width:0}
.ui-copy.block .ui-copy-value{flex:1;white-space:normal;word-break:break-all;overflow:visible}
.ui-copy-btn{display:inline-flex;align-items:center;gap:4px;height:26px;padding:0 8px;color:var(--ink-2);font-size:var(--fs-caption);border:1px solid transparent}
.ui-copy-btn:hover{background:var(--tile-3);color:var(--ink)}
</style>
