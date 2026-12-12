<template>
  <main class="ct-page">
    <div class="ct-bar no-print">
      <strong>{{ kind === 'sale' ? $t('فاتورة بيع مستعمل') : $t('فاتورة شراء مستعمل') }}</strong>
      <UiBadge v-if="doc?.status === 'cancelled'" tone="danger">{{ $t('ملغية') }}</UiBadge>
      <span class="grow"></span>
      <UiButton variant="ghost" icon="close" :to="kind === 'sale' ? '/used/invoices' : '/used/invoices?kind=purchases'">{{ $t('رجوع') }}</UiButton>
      <UiButton v-if="kind === 'purchase' && devices.length" variant="secondary" icon="barcode" @click="printDeviceLabels(devices)">{{ $t('اطبع ملصقات الأجهزة') }}</UiButton>
      <UiButton v-if="doc?.status === 'done' && can('used.cancel')" variant="danger" icon="ban" @click="cancel">{{ $t('الغي الفاتورة') }}</UiButton>
      <UiButton variant="primary" icon="printer" :disabled="!doc" @click="print">{{ $t('اطبع') }}</UiButton>
    </div>
    <UiAlert v-if="fresh && doc" tone="success" class="no-print" style="max-width:210mm;margin:16px auto 0">
      {{ kind === 'purchase' ? $t('الفاتورة اتسجلت. اطبع ملصق لكل جهاز والزقه عليه، وبعدين ابعته للفحص من صفحة الجهاز.') : $t('الفاتورة اتسجلت. اطبعها وسلّمها للمشتري.') }}
    </UiAlert>
    <p v-if="error" class="ct-sheet">{{ error }}</p>
    <article v-if="doc" class="ct-sheet">
      <header class="ct-head">
        <div><h1>{{ me?.tenant.name }}</h1><p>{{ kind === 'sale' ? $t('فاتورة بيع جهاز مستعمل') : $t('فاتورة شراء جهاز مستعمل') }}<template v-if="doc.branch_name"> · {{ doc.branch_name }}</template></p></div>
        <div class="ct-code"><strong class="ltr">{{ doc.code }}</strong><span>{{ fmtDate(doc.created_at, true) }}</span><span v-if="doc.status === 'cancelled'" style="color:#b42318;font-weight:700">{{ $t('ملغية: {0}', [doc.cancel_reason]) }}</span></div>
      </header>
      <table class="ct-kv">
        <tbody>
          <tr><th>{{ kind === 'sale' ? $t('المشتري') : $t('البائع') }}</th><td>{{ (kind === 'sale' ? doc.customer_name : doc.seller_name) || $t('مشتري نقدي') }}</td>
              <th>{{ $t('الموبايل') }}</th><td class="ltr">{{ (kind === 'sale' ? doc.customer_phone : doc.seller_phone) || '—' }}</td></tr>
          <tr v-if="kind === 'purchase' && doc.national_id"><th>{{ $t('رقم البطاقة') }}</th><td class="ltr" colspan="3">{{ doc.national_id }}</td></tr>
          <tr><th>{{ $t('الموظف') }}</th><td>{{ doc.by_label || '—' }}</td><th>{{ $t('طريقة الدفع') }}</th><td>{{ UG_METHOD[doc.method] }}</td></tr>
        </tbody>
      </table>
      <table class="ct-lines">
        <thead><tr><th>#</th><th>{{ $t('الجهاز') }}</th><th>{{ $t('IMEI / سيريال') }}</th><th>{{ $t('الحالة') }}</th><th class="n">{{ $t('السعر') }}</th></tr></thead>
        <tbody>
          <tr v-for="(l, i) in rows" :key="l.code">
            <td>{{ i + 1 }}</td>
            <td><strong>{{ deviceName(l) }}</strong><span v-if="l.details"> · {{ l.details }}</span><br><small class="ltr">{{ l.code }}</small><small v-if="l.accessories"> · {{ l.accessories }}</small></td>
            <td class="ltr"><span v-if="l.imei1">{{ l.imei1 }}</span><template v-if="l.imei2"><br>{{ l.imei2 }}</template><template v-if="l.serial"><br>{{ l.serial }}</template></td>
            <td>{{ UG_GRADE[l.grade] }}</td>
            <td class="n">{{ fmtDec(l.price) }}</td>
          </tr>
        </tbody>
        <tfoot>
          <template v-if="kind === 'sale'">
            <tr><td colspan="4">{{ $t('الأجهزة') }}</td><td class="n">{{ fmtDec(doc.subtotal) }}</td></tr>
            <tr v-if="doc.discount"><td colspan="4">{{ $t('خصم') }}</td><td class="n">−{{ fmtDec(doc.discount) }}</td></tr>
            <tr v-if="doc.extra"><td colspan="4">{{ $t('إضافات') }}</td><td class="n">{{ fmtDec(doc.extra) }}</td></tr>
          </template>
          <tr class="big"><td colspan="4">{{ $t('الإجمالي') }}</td><td class="n">{{ fmtMoney(doc.total, cur) }}</td></tr>
          <tr><td colspan="4">{{ kind === 'sale' ? $t('المدفوع') : $t('اتدفع للبائع') }}</td><td class="n">{{ fmtMoney(doc.paid, cur) }}</td></tr>
          <tr v-if="doc.rest > 0"><td colspan="4"><strong>{{ kind === 'sale' ? $t('الباقي على المشتري') : $t('الباقي للبائع') }}</strong></td><td class="n"><strong>{{ fmtMoney(doc.rest, cur) }}</strong></td></tr>
        </tfoot>
      </table>
      <p v-if="doc.note">{{ doc.note }}</p>
      <section class="ct-terms">
        <p v-if="kind === 'purchase'">{{ $t('أقر أنا البائع إن الأجهزة دي ملكي وخالية من أي نزاع، وإني استلمت المبلغ المكتوب أعلاه.') }}</p>
        <p v-else>{{ $t('الجهاز مستعمل واتسلم للمشتري بعد ما شافه وجرّبه وبالحالة المكتوبة أعلاه.') }}</p>
      </section>
      <div class="ct-sign">
        <div><span>{{ kind === 'purchase' ? $t('البائع') : $t('المشتري') }}</span><i></i></div>
        <div><span>{{ $t('عن المحل') }}</span><i></i></div>
      </div>
    </article>
  </main>
</template>
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { UiAlert, UiBadge, UiButton, fmtDate, fmtDec, fmtMoney, prompt, toast } from '../../ui';
import { api, errText } from '../../api';
import { printIfCopy, printPage } from '../printing';
import { can, me } from '../session';
import { t } from '../../i18n';
import { UG_GRADE, UG_METHOD, deviceName, printDeviceLabels } from '../used';
import '../contract.css';

/** A used-goods invoice on A4, both sides sign; from here it is printed, its devices labelled, or it is cancelled with a reason. */
const route = useRoute();
const kind = computed(() => (route.params.kind === 'sale' ? 'sale' : 'purchase'));
const fresh = computed(() => route.query.new === '1');
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const data = ref<any>(null); const error = ref('');
const doc = computed(() => (kind.value === 'sale' ? data.value?.sale : data.value?.purchase) || null);
const devices = computed(() => (kind.value === 'purchase' ? data.value?.devices || [] : []));
const rows = computed(() => (kind.value === 'sale' ? data.value?.lines || [] : devices.value.map((d: any) => ({ ...d, price: d.cost }))));
async function load() {
  try { data.value = await api.get(`/api/v1/used/${kind.value === 'sale' ? 'sales' : 'purchases'}/${route.params.id}`); document.title = doc.value.code; }
  catch (e) { error.value = errText(e); }
}
async function print() {
  if (kind.value === 'sale') api.post(`/api/v1/used/sales/${doc.value.id}/printed`, {}).catch(() => undefined);
  await printPage('a4');
}
async function cancel() {
  const why = await prompt({ title: t('إلغاء {0}', [doc.value.code]), label: t('سبب الإلغاء'), placeholder: kind.value === 'sale' ? t('المشتري رجّع الجهاز…') : t('البائع رجع في كلامه، الجهاز طلع مسروق…'), confirmLabel: t('الغي الفاتورة') });
  if (!why || why.trim().length < 3) return;
  try {
    await api.post(`/api/v1/used/${kind.value === 'sale' ? 'sales' : 'purchases'}/${doc.value.id}/cancel`, { reason: why.trim() });
    toast.success(kind.value === 'sale' ? t('الفاتورة اتلغت والأجهزة رجعت جاهزة للبيع') : t('الفاتورة اتلغت والأجهزة رجعت للبائع'));
    await load();
  } catch (e) { toast.error(errText(e)); }
}
onMounted(async () => { await load(); printIfCopy('a4', { failed: error.value || null }); });
</script>
