<template>
  <main class="ct-page">
    <div class="ct-bar no-print">
      <strong>{{ kind === 'sale' ? $t('فاتورة بيع مستعمل') : $t('فاتورة شراء مستعمل') }}</strong>
      <UiBadge v-if="doc?.status === 'cancelled'" tone="danger">{{ $t('ملغية') }}</UiBadge>
      <span class="grow"></span>
      <UiButton variant="ghost" icon="close" :to="kind === 'sale' ? '/used/invoices' : '/used/invoices?kind=purchases'">{{ $t('رجوع') }}</UiButton>
      <UiButton v-if="kind === 'purchase' && devices.length" variant="secondary" icon="barcode" @click="labelList = devices">{{ $t('اطبع ملصقات الأجهزة') }}</UiButton>
      <UiButton v-if="kind === 'sale' && doc?.status === 'done' && can('used.return') && returnable.length" variant="secondary" icon="refresh" @click="openReturn">{{ $t('مرتجع') }}</UiButton>
      <UiButton v-if="doc?.status === 'done' && can('used.cancel') && !anyReturned" variant="danger" icon="ban" @click="cancel">{{ $t('الغي الفاتورة') }}</UiButton>
      <UiButton variant="primary" icon="printer" :disabled="!doc" @click="print">{{ $t('اطبع') }}</UiButton>
    </div>
    <UiAlert v-if="fresh && doc" tone="success" class="no-print" style="max-width:210mm;margin:16px auto 0">
      {{ kind === 'purchase' ? $t('الفاتورة اتسجلت. اطبع ملصق لكل جهاز والزقه عليه، وبعدين ابعته للفحص من صفحة الجهاز.') : $t('الفاتورة اتسجلت. اطبعها وسلّمها للمشتري.') }}
    </UiAlert>
    <section v-if="kind === 'purchase' && doc?.id_photos?.length" class="panel no-print" style="max-width:210mm;margin:16px auto 0">
      <div class="panel-head"><h2>{{ $t('صورة بطاقة البائع') }}</h2><span class="caption t-3">{{ $t('مبتطبعش، محفوظة هنا بس') }}</span></div>
      <div class="panel-body"><PhotoShots :model-value="doc.id_photos" upload="" :removable="false" :can-add="false" :title="$t('صورة بطاقة البائع')" /></div>
    </section>
    <section v-if="kind === 'purchase' && devicePhotos.length" class="panel no-print" style="max-width:210mm;margin:16px auto 0">
      <div class="panel-head"><h2>{{ $t('صور الأجهزة وقت الشراء') }}</h2></div>
      <div class="panel-body"><PhotoShots :model-value="devicePhotos" upload="" :removable="false" :can-add="false" :title="$t('صور الأجهزة')" /></div>
    </section>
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
          <tr v-if="kind === 'purchase' && (doc.national_id || doc.has_id_photo)"><th>{{ $t('رقم البطاقة') }}</th><td class="ltr">{{ doc.national_id || '—' }}</td>
              <th>{{ $t('صورة البطاقة') }}</th><td>{{ doc.has_id_photo ? $t('محفوظة في البرنامج') : '—' }}</td></tr>
          <tr><th>{{ $t('الموظف') }}</th><td>{{ doc.by_label || '—' }}</td><th>{{ $t('طريقة الدفع') }}</th><td>{{ UG_METHOD[doc.method] }}</td></tr>
        </tbody>
      </table>
      <table class="ct-lines">
        <thead><tr><th>#</th><th>{{ $t('الجهاز') }}</th><th>{{ $t('IMEI / سيريال') }}</th><th>{{ $t('الحالة') }}</th><th class="n">{{ $t('السعر') }}</th></tr></thead>
        <tbody>
          <tr v-for="(l, i) in rows" :key="l.code">
            <td>{{ i + 1 }}</td>
            <td><strong>{{ deviceName(l) }}</strong><span v-if="l.details"> · {{ l.details }}</span><br><small class="ltr">{{ l.code }}</small><small v-if="l.accessories"> · {{ l.accessories }}</small>
              <template v-if="kind === 'sale' && l.warranty_until"><br><small><strong>{{ $t('ضمان لحد {0}', [fmtDate(l.warranty_until)]) }}</strong></small></template>
              <template v-if="l.returned_at"><br><small style="color:#b42318"><strong>{{ $t('رجع ({0}) واترد {1}', [l.return_code, fmtMoney(l.refunded || 0, cur)]) }}</strong></small></template></td>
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
        <p v-if="kind === 'sale' && doc.warranty_days">{{ $t('الضمان {0} يوم من تاريخ الفاتورة على عيوب التشغيل، ومش بيشمل الكسر أو المياه أو فتح الجهاز بره المحل.', [doc.warranty_days]) }}</p>
      </section>
      <div class="ct-sign">
        <div><span>{{ kind === 'purchase' ? $t('البائع') : $t('المشتري') }}</span><i></i></div>
        <div><span>{{ $t('عن المحل') }}</span><i></i></div>
      </div>
    </article>

    <UiModal :open="retOpen" :title="$t('مرتجع من {0}', [doc?.code || ''])" size="lg" @close="retOpen = false">
      <div class="stack">
        <p class="caption t-2">{{ $t('اختار الجهاز اللي راجع واكتب المبلغ اللي هيرجع للمشتري. الجهاز بيرجع «تحت الفحص» قبل ما يتباع تاني.') }}</p>
        <div v-for="l in returnable" :key="l.device_id" class="ug-sell-line">
          <label class="row" style="gap:10px;min-width:0">
            <input v-model="ret.pick[l.device_id]" type="checkbox" :aria-label="deviceName(l)" style="width:20px;height:20px" />
            <span class="stack" style="gap:0;min-width:0"><strong class="sm">{{ deviceName(l) }}</strong>
              <span class="caption t-3"><span class="mono ltr">{{ l.code }}</span> · {{ $t('اتباع بـ {0}', [fmtMoney(l.net, cur)]) }} · <span :class="l.in_warranty ? 'ug-in' : 't-3'">{{ l.warranty_until ? (l.in_warranty ? $t('في الضمان') : $t('الضمان خلص')) : $t('من غير ضمان') }}</span></span></span>
          </label>
          <UiInput v-model.number="ret.amount[l.device_id]" type="number" min="0" inputmode="decimal" :disabled="!ret.pick[l.device_id]" :aria-label="$t('المبلغ اللي هيرجع')" />
          <span></span>
        </div>
        <div class="form-grid">
          <UiField :label="$t('الفلوس هترجع إزاي؟')" v-slot="x"><UiSelect :id="x.id" v-model="ret.settle" :options="[{ value: 'cash', label: $t('من خزنة المستعمل') }, ...(doc?.account_id ? [{ value: 'account', label: $t('تتخصم من اللي عليه') }] : [])]" /></UiField>
          <UiField :label="$t('سبب المرتجع')" required v-slot="x"><UiInput :id="x.id" v-model="ret.reason" :placeholder="$t('الشاشة فيها مشكلة، غيّر رأيه…')" /></UiField>
        </div>
        <div class="ug-line total"><span>{{ $t('هيرجع للمشتري') }}</span><span class="num">{{ fmtMoney(retTotal, cur) }}</span></div>
      </div>
      <template #footer>
        <UiButton variant="primary" :loading="retBusy" :disabled="!retLines.length || ret.reason.trim().length < 3" @click="saveReturn">{{ $t('سجّل المرتجع') }}</UiButton>
        <UiButton variant="ghost" @click="retOpen = false">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>
    <UsedLabelDialog :devices="labelList" @close="labelList = null" />
  </main>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useRoute } from 'vue-router';
import { UiAlert, UiBadge, UiButton, UiField, UiInput, UiModal, UiSelect, fmtDate, fmtDec, fmtMoney, prompt, toast } from '../../ui';
import { api, errText } from '../../api';
import { printIfCopy, printPage } from '../printing';
import { can, me } from '../session';
import { t } from '../../i18n';
import { UG_GRADE, UG_METHOD, deviceName } from '../used';
import UsedLabelDialog from '../components/UsedLabelDialog.vue';
import PhotoShots from '../components/PhotoShots.vue';
import '../contract.css';
import '../used.css';
const labelList = ref<any[] | null>(null);

/** A used-goods invoice on A4, both sides sign; from here it is printed, its devices labelled, or it is cancelled with a reason. */
const route = useRoute();
const kind = computed(() => (route.params.kind === 'sale' ? 'sale' : 'purchase'));
const fresh = computed(() => route.query.new === '1');
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const data = ref<any>(null); const error = ref('');
const devicePhotos = computed(() => (data.value?.devices || []).flatMap((d: any) => d.photos || []));
const doc = computed(() => (kind.value === 'sale' ? data.value?.sale : data.value?.purchase) || null);
const devices = computed(() => (kind.value === 'purchase' ? data.value?.devices || [] : []));
const rows = computed(() => (kind.value === 'sale' ? data.value?.lines || [] : devices.value.map((d: any) => ({ ...d, price: d.cost }))));
/** A return: which devices, how much goes back to the buyer, from the box or off what they owe, and why. */
const anyReturned = computed(() => kind.value === 'sale' && (data.value?.lines || []).some((l: any) => l.returned_at));
const returnable = computed(() => (kind.value === 'sale' ? (data.value?.lines || []).filter((l: any) => !l.returned_at) : []));
const retOpen = ref(false); const retBusy = ref(false);
const ret = reactive<any>({ pick: {}, amount: {}, settle: 'cash', reason: '' });
const retLines = computed(() => returnable.value.filter((l: any) => ret.pick[l.device_id]).map((l: any) => ({ device_id: l.device_id, amount: Number(ret.amount[l.device_id]) || 0 })));
const retTotal = computed(() => retLines.value.reduce((s: number, l: any) => s + l.amount, 0));
function openReturn() {
  Object.assign(ret, { pick: {}, amount: Object.fromEntries(returnable.value.map((l: any) => [l.device_id, l.net])), settle: 'cash', reason: '' });
  retOpen.value = true;
}
async function saveReturn() {
  retBusy.value = true;
  try {
    const r = await api.post(`/api/v1/used/sales/${doc.value.id}/returns`, { lines: retLines.value, settle: ret.settle, reason: ret.reason.trim() });
    retOpen.value = false; toast.success(t('المرتجع اتسجل: رجع {0}، والجهاز راح للفحص', [fmtMoney(r.amount, cur.value)])); await load();
  } catch (e) { toast.error(errText(e)); } finally { retBusy.value = false; }
}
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
