<template>
  <UiModal :open="open" :title="car ? $t('بيانات العربية') : $t('عربية جديدة')" @close="$emit('close')">
    <div class="stack">
      <div class="cf-preview"><CarPlate :letters="f.plate_letters" :numbers="f.plate_numbers" size="lg" /></div>
      <div v-if="!car && !customer" class="form-grid">
        <UiField :label="$t('اسم العميل')" v-slot="x"><UiInput :id="x.id" v-model="f.name" :placeholder="$t('الأسطى رضا')" /></UiField>
        <UiField :label="$t('الموبايل')" v-slot="x"><UiInput :id="x.id" v-model="f.phone" type="tel" dir="ltr" inputmode="tel" /></UiField>
      </div>
      <p v-else-if="customer" class="caption t-2" style="margin:0">{{ $t('عربية {0}', [customer.name]) }}</p>
      <div class="form-grid">
        <UiField :label="$t('حروف اللوحة')" :hint="$t('زي ما هي على العربية')" v-slot="x"><UiInput :id="x.id" v-model="f.plate_letters" :placeholder="$t('ر ق ب')" /></UiField>
        <UiField :label="$t('أرقام اللوحة')" v-slot="x"><UiInput :id="x.id" v-model="f.plate_numbers" inputmode="numeric" placeholder="4567" /></UiField>
      </div>
      <CarPicker :tree="tree" :vehicle-id="f.vehicle_id" :year="f.year" @change="(v) => { f.vehicle_id = v.vehicle_id; f.year = v.year; }" />
      <div class="form-grid">
        <UiField :label="$t('رقم الشاسيه')" :hint="$t('اختياري — بيفرق في قطع زي الموتور والفتيس')" v-slot="x"><UiInput :id="x.id" v-model="f.chassis" mono /></UiField>
        <UiField :label="$t('اللون')" v-slot="x"><UiInput :id="x.id" v-model="f.color" :placeholder="$t('فضي')" /></UiField>
      </div>
      <UiField :label="$t('ملاحظات')" v-slot="x"><UiInput :id="x.id" v-model="f.notes" :placeholder="$t('بيغيّر زيت كل 5000 كيلو')" /></UiField>
    </div>
    <template #footer>
      <UiButton v-if="car" variant="ghost" icon="trash" @click="archive">{{ $t('شيلها من عربياته') }}</UiButton>
      <span class="grow"></span>
      <UiButton variant="primary" icon="check" :disabled="!ok" :loading="busy" @click="save">{{ $t('حفظ') }}</UiButton>
    </template>
  </UiModal>
</template>
<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { UiButton, UiField, UiInput, UiModal, confirm, toast } from '../../ui';
import { api, errText } from '../../api';
import { t } from '../../i18n';
import CarPlate from './CarPlate.vue';
import CarPicker from './CarPicker.vue';
/** A customer's car: its plate (drawn as it is typed), the model and year, the chassis. A new customer is made by phone on the way. */
const p = defineProps<{ open: boolean; tree: any[]; customer?: { id: string; name: string } | null; car?: any | null }>();
const emit = defineEmits<{ (e: 'close'): void; (e: 'saved', car: any): void }>();
const busy = ref(false);
const f = reactive<any>({});
watch(() => p.open, (o) => {
  if (!o) return;
  const c = p.car || {};
  Object.assign(f, { name: '', phone: '', plate_letters: c.plate_letters || '', plate_numbers: c.plate_numbers || '', vehicle_id: c.vehicle_id || null, year: c.year || null, chassis: c.chassis || '', color: c.color || '', notes: c.notes || '' });
}, { immediate: true });
const ok = computed(() => (p.car || p.customer || (f.name.trim().length >= 2 && f.phone.trim().length >= 6)) && (f.vehicle_id || f.plate_numbers.trim()));
const nz = (s: string) => (s || '').trim() || null;
const body = () => ({ vehicle_id: f.vehicle_id, year: f.year, plate_letters: nz(f.plate_letters), plate_numbers: nz(f.plate_numbers), chassis: nz(f.chassis), color: nz(f.color), notes: nz(f.notes) });
async function save() {
  busy.value = true;
  try {
    if (p.car) { await api.put(`/api/v1/parts/cars/${p.car.id}`, body()); emit('saved', { ...p.car, ...body() }); }
    else {
      const customerId = p.customer?.id || (await api.post('/api/v1/parts/customers', { name: f.name.trim(), phone: f.phone.trim() })).id;
      emit('saved', await api.post('/api/v1/parts/cars', { customer_id: customerId, ...body() }));
    }
    toast.success(t('اتحفظت'));
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
async function archive() {
  if (!(await confirm({ title: t('تشيل العربية دي؟'), message: t('تاريخها بيفضل في الفواتير، بس مش هتظهر في عربياته.'), danger: true, confirmLabel: t('شيلها'), cancelLabel: t('سيبها') }))) return;
  busy.value = true;
  try { await api.put(`/api/v1/parts/cars/${p.car.id}`, { ...body(), status: 'archived' }); emit('saved', { ...p.car, status: 'archived' }); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
</script>
<style>
.cf-preview{display:grid;place-items:center;padding:14px 0 6px;background:var(--tile-2);border-radius:var(--r-2)}
</style>
