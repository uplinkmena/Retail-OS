<template>
  <div class="stack lg">
    <PageHeader :title="$t('إعداد الوحدات')" :description="$t('كل نوع وحدة بسعر الليلة والتأمين، وكام وحدة منه بأكوادها. التفاصيل الزيادة من «التأجير».')">
      <template #actions><UiButton v-if="can('rental.manage')" variant="primary" icon="plus" @click="openNew">{{ $t('نوع وحدات جديد') }}</UiButton></template>
    </PageHeader>
    <section class="panel">
      <UiSkeleton v-if="!s" :lines="5" style="padding:18px" />
      <UiEmpty v-else-if="!s.items.length" icon="bed" :title="$t('لسه مفيش وحدات')" :text="$t('مثلًا: «شقة غرفتين» بـ 800 الليلة، 4 وحدات من A-101.')" />
      <ul v-else class="tr-list">
        <li v-for="i in s.items" :key="i.id" class="tr-row">
          <span class="tr-main"><strong class="sm">{{ i.name }}</strong><span class="caption t-3">{{ i.units.map((u: any) => u.code).join('، ') }}</span></span>
          <span class="sm tr-num">{{ i.pricing === 'per_night' ? $t('{0} لليلة', [fmtMoney(i.price, cur)]) : fmtMoney(i.price, cur) }}</span>
          <span v-if="i.security" class="caption t-2">{{ $t('تأمين {0}', [fmtMoney(i.security, cur)]) }}</span>
        </li>
      </ul>
    </section>
    <UiModal :open="newOpen" :title="$t('نوع وحدات جديد')" @close="newOpen = false">
      <div class="stack">
        <UiField :label="$t('الاسم')" required><UiInput v-model="f.name" :placeholder="$t('شقة غرفتين وصالة')" /></UiField>
        <div class="tr-grid2">
          <UiField :label="$t('سعر الليلة')" required><UiInput v-model="f.price" inputmode="decimal" /></UiField>
          <UiField :label="$t('التأمين')"><UiInput v-model="f.security" inputmode="decimal" /></UiField>
          <UiField :label="$t('عدد الوحدات')"><UiInput v-model="f.count" inputmode="numeric" /></UiField>
          <UiField :label="$t('كود أول وحدة')" :hint="$t('الباقي بيتعد بعده: A-101، A-102…')"><UiInput v-model="f.first_code" dir="ltr" /></UiField>
        </div>
      </div>
      <template #footer><UiButton variant="primary" icon="check" :loading="busy" :disabled="f.name.trim().length < 2 || !(toNum(f.price) >= 0) || !f.first_code.trim()" @click="save">{{ $t('احفظ') }}</UiButton></template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiButton, UiEmpty, UiField, UiInput, UiModal, UiSkeleton, fmtMoney, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { toNum } from '../contractors';
import '../nursery.css';
import '../trades.css';

/** The kinds of unit with their nightly price and security, and their units by code. */
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const s = ref<any>(null); const newOpen = ref(false); const busy = ref(false);
const f = reactive({ name: '', price: '', security: '', count: '1', first_code: 'A-101' });
async function load() { try { s.value = await api.get('/api/v1/rental/setup'); } catch (e) { toast.error(errText(e)); } }
function openNew() { newOpen.value = true; Object.assign(f, { name: '', price: '', security: '', count: '1', first_code: `A-${101 + (s.value?.items.reduce((n: number, i: any) => n + i.units.length, 0) || 0)}` }); }
async function save() {
  busy.value = true;
  try { const r = await api.post('/api/v1/stays/units', { name: f.name.trim(), price: toNum(f.price), security: toNum(f.security), count: Math.max(1, Math.round(toNum(f.count))), first_code: f.first_code.trim() }); toast.success(t('اتضافت {0} وحدة', [r.units.length])); newOpen.value = false; await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
onMounted(load);
</script>
