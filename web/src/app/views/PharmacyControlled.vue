<template>
  <div class="stack lg">
    <PageHeader :title="$t('دفتر الأدوية المراقبة')" :description="$t('كل دوا مراقب اتباع بيستنى هنا لحد ما يتسجل باسم المريض ورقمه القومي والدكتور. اللي اتسجل مبيتعدلش.')" :crumbs="[{ label: $t('الصيدلية'), to: '/' }]">
      <template #actions><UiButton variant="outline" icon="printer" :disabled="!d?.items.length" @click="print">{{ $t('اطبع الدفتر') }}</UiButton></template>
    </PageHeader>

    <section class="panel">
      <div class="panel-head"><h2>{{ $t('محتاج يتسجل') }}</h2><span class="caption t-3">{{ $t('آخر 30 يوم') }}</span></div>
      <div class="panel-body flush">
        <UiSkeleton v-if="!d" :lines="3" />
        <p v-else-if="!d.pending.length" class="nf-none">{{ $t('مفيش حاجة مستنية. كل المراقب اللي اتباع متسجل.') }}</p>
        <div v-for="k in d?.pending || []" :key="k.sale_id + k.product_id" class="tr-row">
          <span class="tr-main"><strong class="sm">{{ k.product_name }} × {{ fmtNum(k.qty, 3) }}</strong><span class="caption t-3">{{ k.sale_code }}، {{ dayText(k.day) }}<template v-if="k.customer_name">، {{ k.customer_name }}</template></span></span>
          <UiButton size="sm" variant="primary" icon="edit" @click="open(k)">{{ $t('سجّل') }}</UiButton>
        </div>
      </div>
    </section>

    <div class="row" style="gap:12px;flex-wrap:wrap;align-items:end">
      <UiField :label="$t('من')"><UiInput v-model="from" type="date" /></UiField>
      <UiField :label="$t('لحد')"><UiInput v-model="to" type="date" /></UiField>
      <UiButton variant="outline" icon="search" @click="load">{{ $t('اعرض') }}</UiButton>
    </div>
    <section class="panel pc-book">
      <div class="panel-head"><h2>{{ $t('الدفتر') }}</h2><span class="caption t-3">{{ d ? $t('{0} سطر', [d.items.length]) : '' }}</span></div>
      <div class="panel-body flush">
        <p v-if="d && !d.items.length" class="nf-none">{{ $t('مفيش حاجة متسجلة في الفترة دي.') }}</p>
        <div v-else-if="d" class="tr-scroll">
          <table class="tr-table">
            <thead><tr><th>{{ $t('التاريخ') }}</th><th>{{ $t('الدوا') }}</th><th class="n">{{ $t('الكمية') }}</th><th>{{ $t('المريض') }}</th><th>{{ $t('الرقم القومي') }}</th><th>{{ $t('الدكتور') }}</th><th>{{ $t('الروشتة') }}</th><th>{{ $t('الفاتورة') }}</th><th>{{ $t('سجّله') }}</th></tr></thead>
            <tbody>
              <tr v-for="k in d.items" :key="k.id">
                <td>{{ fmtDate(k.created_at) }}</td><td>{{ k.product_name }}</td><td class="n">{{ fmtNum(k.qty, 3) }}</td><td>{{ k.patient_name }}</td><td dir="ltr" class="mono">{{ k.national_id || '' }}</td><td>{{ k.doctor || '' }}</td><td>{{ k.rx_ref || '' }}</td><td>{{ k.sale_code }}</td><td>{{ k.by_label }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </section>

    <UiModal :open="!!cur" :title="cur ? $t('سجّل {0}', [cur.product_name]) : ''" size="sm" @close="cur = null">
      <form v-if="cur" class="stack" @submit.prevent="save">
        <p class="caption t-3" style="margin:0">{{ cur.sale_code }}، {{ dayText(cur.day) }}، {{ $t('الكمية {0}', [fmtNum(cur.qty, 3)]) }}</p>
        <UiField :label="$t('اسم المريض')" required><UiInput v-model="f.patient_name" /></UiField>
        <UiField :label="$t('الرقم القومي')" :hint="$t('14 رقم')" :error="nidError"><UiInput v-model="f.national_id" inputmode="numeric" dir="ltr" mono /></UiField>
        <UiField :label="$t('الدكتور')"><UiInput v-model="f.doctor" /></UiField>
        <UiField :label="$t('رقم الروشتة أو بياناتها')"><UiInput v-model="f.rx_ref" /></UiField>
        <div class="row" style="justify-content:flex-end;gap:8px"><UiButton variant="ghost" @click="cur = null">{{ $t('إلغاء') }}</UiButton><UiButton type="submit" variant="primary" icon="check" :loading="busy" :disabled="f.patient_name.trim().length < 2 || !!nidError">{{ $t('سجّل في الدفتر') }}</UiButton></div>
      </form>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiButton, UiField, UiInput, UiModal, UiSkeleton, fmtDate, fmtNum, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { t } from '../../i18n';
import { dayText } from '../bookings';
import '../nursery.css';
import '../trades.css';

/** The controlled register: each controlled line sold, written once with the patient, their national ID and the doctor. */
const d = ref<any>(null); const from = ref(''); const to = ref(''); const cur = ref<any>(null); const busy = ref(false);
const f = reactive<any>({ patient_name: '', national_id: '', doctor: '', rx_ref: '' });
const nidError = computed(() => { const v = String(f.national_id || '').replace(/[٠-٩]/g, (x) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(x))).trim(); return v && !/^\d{14}$/.test(v) ? t('الرقم القومي 14 رقم') : ''; });
async function load() {
  try { d.value = await api.get('/api/v1/pharmacy/controlled' + qs({ from: from.value || undefined, to: to.value || undefined })); from.value = d.value.from; to.value = d.value.to; }
  catch (e) { toast.error(errText(e)); }
}
function open(k: any) { cur.value = k; Object.assign(f, { patient_name: k.customer_name || '', national_id: '', doctor: '', rx_ref: '' }); }
async function save() {
  busy.value = true;
  try { await api.post('/api/v1/pharmacy/controlled', { sale_id: cur.value.sale_id, product_id: cur.value.product_id, patient_name: f.patient_name.trim(), national_id: f.national_id.trim() || null, doctor: f.doctor.trim() || null, rx_ref: f.rx_ref.trim() || null }); toast.success(t('اتسجل في الدفتر')); cur.value = null; await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
const print = () => window.print();
onMounted(load);
</script>
<style>
@media print{body *{visibility:hidden}.pc-book,.pc-book *{visibility:visible}.pc-book{position:absolute;inset:0;border:0;box-shadow:none;background:#fff;color:#000}.pc-book .tr-scroll{overflow:visible}}
</style>
