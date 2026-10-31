<template>
  <UiModal :open="open" :title="$t('اطلب قطعة مش عندنا')" @close="$emit('close')">
    <div class="stack">
      <div v-if="preset?.customer_id" class="prf-who"><UiIcon name="user" :size="16" /><strong class="sm">{{ preset.customer_label }}</strong></div>
      <div v-else class="form-grid">
        <UiField :label="$t('اسم العميل')" v-slot="x"><UiInput :id="x.id" v-model="f.name" /></UiField>
        <UiField :label="$t('الموبايل')" :hint="$t('عليه هيوصله إن القطعة وصلت')" v-slot="x"><UiInput :id="x.id" v-model="f.phone" type="tel" dir="ltr" inputmode="tel" /></UiField>
      </div>
      <div v-if="preset?.vehicle_label" class="prf-who"><UiIcon name="car" :size="16" /><span class="sm">{{ preset.vehicle_label }}</span></div>
      <UiField v-else :label="$t('العربية')" v-slot="x"><UiInput :id="x.id" v-model="f.vehicle" :placeholder="$t('هيونداي فيرنا 2015')" /></UiField>
      <UiField :label="$t('القطعة')" v-slot="x"><UiInput :id="x.id" v-model="f.part" :placeholder="$t('طقم دبرياج')" /></UiField>
      <div class="form-grid">
        <UiField :label="$t('رقم القطعة')" :hint="$t('لو العميل معاه الرقم أو القطعة القديمة')" v-slot="x"><UiInput :id="x.id" v-model="f.number" mono /></UiField>
        <UiField :label="$t('العدد')" v-slot="x"><UiInput :id="x.id" v-model="f.qty" type="number" min="1" dir="ltr" /></UiField>
      </div>
      <UiField :label="$t('ملاحظات')" v-slot="x"><UiInput :id="x.id" v-model="f.notes" :placeholder="$t('عايزها أصلي بس')" /></UiField>
    </div>
    <template #footer><UiButton variant="primary" icon="check" :disabled="!ok" :loading="busy" @click="save">{{ $t('سجّل الطلب') }}</UiButton></template>
  </UiModal>
</template>
<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { UiButton, UiField, UiIcon, UiInput, UiModal, toast } from '../../ui';
import { api, errText } from '../../api';
import { t } from '../../i18n';
/** A part the shelf does not have, written down for the customer: who, which car, what — and they hear on WhatsApp when it comes. */
const p = defineProps<{ open: boolean; preset?: any }>();
const emit = defineEmits<{ (e: 'close'): void; (e: 'saved', r: any): void }>();
const busy = ref(false);
const f = reactive({ name: '', phone: '', vehicle: '', part: '', number: '', qty: '1', notes: '' });
watch(() => p.open, (o) => { if (o) Object.assign(f, { name: '', phone: '', vehicle: '', part: p.preset?.part_text || '', number: p.preset?.number || '', qty: '1', notes: '' }); }, { immediate: true });
const ok = computed(() => (p.preset?.customer_id || f.name.trim().length >= 2) && f.part.trim().length >= 2 && Number(f.qty) > 0);
async function save() {
  busy.value = true;
  const nz = (s: string) => s.trim() || null;
  try {
    const r = await api.post('/api/v1/parts/requests', {
      customer_id: p.preset?.customer_id || null, customer_label: p.preset?.customer_id ? p.preset.customer_label : f.name.trim(), phone: p.preset?.customer_id ? null : nz(f.phone),
      car_id: p.preset?.car_id || null, vehicle_id: p.preset?.vehicle_id || null, vehicle_label: p.preset?.vehicle_label || nz(f.vehicle),
      part_text: f.part.trim(), number: nz(f.number), qty: Number(f.qty), notes: nz(f.notes) });
    toast.success(t('الطلب اتسجّل — {0}', [r.code])); emit('saved', r);
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
</script>
<style>
.prf-who{display:flex;align-items:center;gap:8px;padding:10px 12px;border-radius:var(--r-2);background:var(--tile-2);color:var(--ink-2)}
</style>
