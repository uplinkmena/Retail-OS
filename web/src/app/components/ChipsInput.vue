<template>
  <div class="chips-in" @click="inp?.focus()">
    <span v-for="(v, i) in modelValue" :key="v + i" class="chip on">{{ v }}<button type="button" class="chip-x" :aria-label="$t('حذف {0}', [v])" @click.stop="remove(i)">×</button></span>
    <input ref="inp" v-model="draft" :placeholder="modelValue.length ? '' : placeholder" :class="{ mono }" :dir="mono ? 'ltr' : undefined" @keydown.enter.prevent="add" @keydown="onKey" @blur="add" />
  </div>
</template>
<script setup lang="ts">
import { ref } from 'vue';
/** Type a value and press Enter (or comma) to add it as a chip; Backspace on an empty box removes the last one. */
const props = defineProps<{ modelValue: string[]; placeholder?: string; mono?: boolean; max?: number }>();
const emit = defineEmits(['update:modelValue', 'added']);
const draft = ref(''); const inp = ref<HTMLInputElement | null>(null);
function add() {
  const parts = draft.value.split(/[,،]/).map((s) => s.trim()).filter(Boolean);
  draft.value = '';
  const next = [...props.modelValue];
  for (const p of parts) if (!next.includes(p) && (!props.max || next.length < props.max)) { next.push(p); emit('added', p); }
  if (next.length !== props.modelValue.length) emit('update:modelValue', next);
}
function remove(i: number) { const next = [...props.modelValue]; next.splice(i, 1); emit('update:modelValue', next); }
function onKey(e: KeyboardEvent) {
  if ((e.key === ',' || e.key === '،') && draft.value.trim()) { e.preventDefault(); add(); }
  if (e.key === 'Backspace' && !draft.value && props.modelValue.length) remove(props.modelValue.length - 1);
}
</script>
<style>
.chips-in{display:flex;flex-wrap:wrap;gap:6px;align-items:center;min-height:40px;padding:5px 8px;border:1px solid var(--line-strong);border-radius:var(--r-2);background:var(--tile);cursor:text}
.chips-in:focus-within{border-color:var(--brand);box-shadow:0 0 0 3px var(--brand-ring)}
.chips-in input{flex:1;min-width:120px;border:0;outline:none;background:transparent;height:28px;font-size:var(--fs-sm)}
.chips-in input.mono{font-family:var(--mono)}
.chips-in input.mono::placeholder{font-family:var(--font)}
[dir="rtl"] .chips-in input.mono::placeholder{direction:rtl;text-align:right}
.chip-x{margin-inline-start:2px;font-size:15px;line-height:1;color:inherit;opacity:.75}
.chip-x:hover{opacity:1}
</style>
