<template>
  <div class="cpk" :class="{ compact }">
    <UiField :label="$t('الماركة')" v-slot="x"><UiSelect :id="x.id" :model-value="make" :options="[{ value: '', label: $t('اختار') }, ...tree.map((m) => ({ value: m.make, label: m.make }))]" @update:model-value="setMake" /></UiField>
    <UiField :label="$t('الموديل')" v-slot="x"><UiSelect :id="x.id" :model-value="model" :disabled="!make" :options="[{ value: '', label: $t('اختار') }, ...models.map((m: any) => ({ value: m.model, label: m.model }))]" @update:model-value="setModel" /></UiField>
    <UiField :label="$t('السنة')" v-slot="x"><UiSelect :id="x.id" :model-value="yearKey" :disabled="!model" :options="[{ value: '', label: $t('اختار') }, ...years.map((y) => ({ value: y.value, label: y.label }))]" @update:model-value="setYear" /></UiField>
  </div>
</template>
<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { UiField, UiSelect } from '../../ui';
import { yearOptions } from '../parts';
/** The car, the way the customer says it: make, then model, then year — and it hands back the car and the year. */
const p = defineProps<{ tree: any[]; vehicleId?: string | null; year?: number | null; compact?: boolean }>();
const emit = defineEmits<{ (e: 'change', v: { vehicle_id: string | null; year: number | null; label: string }): void }>();
const make = ref(''); const model = ref(''); const yearKey = ref('');
const models = computed(() => p.tree.find((m) => m.make === make.value)?.models || []);
const years = computed(() => { const m = models.value.find((x: any) => x.model === model.value); return m ? yearOptions(m.ranges) : []; });
function sync() {
  if (!p.vehicleId) { if (yearKey.value) { make.value = ''; model.value = ''; yearKey.value = ''; } return; }
  for (const m of p.tree) for (const mo of m.models) for (const r of mo.ranges) if (r.id === p.vehicleId) {
    make.value = m.make; model.value = mo.model;
    const y = p.year && p.year >= r.year_from && p.year <= r.year_to ? p.year : r.year_to;
    yearKey.value = `${r.id}:${y}`; return;
  }
}
watch(() => [p.vehicleId, p.year, p.tree], sync, { immediate: true });
function out() {
  const y = years.value.find((x) => x.value === yearKey.value);
  emit('change', y ? { vehicle_id: y.vehicle_id, year: y.year, label: `${make.value} ${model.value} ${y.year}` } : { vehicle_id: null, year: null, label: '' });
}
function setMake(v: any) { make.value = String(v || ''); model.value = ''; yearKey.value = ''; const ms = models.value; if (ms.length === 1) setModel(ms[0].model); else out(); }
function setModel(v: any) { model.value = String(v || ''); yearKey.value = ''; out(); }
function setYear(v: any) { yearKey.value = String(v || ''); out(); }
</script>
<style>
.cpk{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}
.cpk.compact .field-label,.cpk.compact label:not(.sr-only){font-size:12px}
@media (max-width:520px){.cpk{grid-template-columns:1fr 1fr}.cpk > :first-child{grid-column:1 / -1}}
</style>
