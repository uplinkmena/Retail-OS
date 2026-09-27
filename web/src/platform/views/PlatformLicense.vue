<template>
  <div class="stack lg">
    <header class="stack sm-gap">
      <h1>{{ $t('الترخيص') }}</h1>
      <p class="t-2 sm">{{ $t('النسخة دي شغّالة بترخيص إيه، وبتغطي كام متجر وكام فرع وكام نقطة بيع.') }}</p>
    </header>

    <UiSkeleton v-if="loading" :lines="6" />
    <template v-else-if="d">
      <UiAlert :tone="tone" :title="headline">
        <div class="stack sm-gap">
          <span>{{ d.state.reason_ar || d.state.reason || blurb }}</span>
          <span v-if="d.state.blocked" class="sm">{{ $t('البيع والمرتجع وقفل الوردية والنسخ الاحتياطي كلهم شغّالين زي ما هم — اللي واقف هو إضافة متجر أو فرع أو نقطة بيع أو مستخدم جديد.') }}</span>
        </div>
      </UiAlert>

      <section class="panel">
        <div class="panel-head"><h2>{{ $t('الترخيص الحالي') }}</h2></div>
        <div class="panel-body">
          <dl class="kv">
            <dt>{{ $t('العميل') }}</dt><dd>{{ d.state.customer || '—' }}</dd>
            <dt>{{ $t('رقم الترخيص') }}</dt><dd class="mono ltr">{{ d.state.license_id || '—' }}</dd>
            <dt>{{ $t('الباقة') }}</dt><dd>{{ d.state.plan || '—' }}</dd>
            <dt>{{ $t('اتعمل في') }}</dt><dd>{{ d.state.issued_at ? fmtDate(d.state.issued_at) : '—' }}</dd>
            <dt>{{ $t('بينتهي في') }}</dt>
            <dd>{{ d.state.expires_at ? fmtDate(d.state.expires_at) : $t('مابينتهيش') }}<span v-if="d.state.days_left !== null && d.state.days_left !== undefined" class="t-3"> · {{ daysText }}</span></dd>
            <dt>{{ $t('رقم التركيب') }}</dt><dd class="mono ltr">{{ d.fingerprint }}</dd>
          </dl>
        </div>
        <div class="panel-body flush">
          <UiTable :columns="limitCols" :rows="limitRows" row-key="key">
            <template #cell-used="{ row }"><span class="num">{{ row.used }}</span></template>
            <template #cell-cap="{ row }"><span class="num">{{ row.cap || $t('من غير حد') }}</span></template>
            <template #cell-state="{ row }">
              <UiBadge :tone="row.cap && row.used >= row.cap ? 'danger' : row.cap && row.used >= row.cap - 1 ? 'warn' : 'neutral'" dot>
                {{ row.cap ? (row.used >= row.cap ? $t('وصل الحد') : $t('فاضل {0}', [row.cap - row.used])) : $t('مفتوح') }}
              </UiBadge>
            </template>
          </UiTable>
        </div>
      </section>

      <section class="panel">
        <div class="panel-head"><h2>{{ $t('تركيب ترخيص') }}</h2></div>
        <div class="panel-body stack">
          <UiAlert tone="info">
            {{ $t('في طريقتين: تلزق المفتاح اللي وصلك من UPLINK هنا على طول — وده بيشتغل حتى لو الجهاز مش على النت خالص — أو تكتب عنوان سيرفر التراخيص وتضغط «فعّل»، وساعتها بيجيب الترخيص لوحده ويجدّده.') }}
          </UiAlert>
          <UiField :label="$t('مفتاح الترخيص')" :hint="$t('نص طويل بيبدأ بـ eyJ — الصقه كله.')" v-slot="x">
            <UiTextarea :id="x.id" v-model="key" mono :rows="4" placeholder="eyJhbGciOiJFZERTQSIs..." />
          </UiField>
          <div class="row" style="gap:8px">
            <UiButton variant="primary" :loading="busy === 'install'" :disabled="!key.trim()" @click="install">{{ $t('ركّب المفتاح') }}</UiButton>
            <UiButton v-if="d.token" variant="ghost" @click="copyToken">{{ $t('انسخ المفتاح المركّب') }}</UiButton>
            <UiButton v-if="d.token" variant="ghost" :loading="busy === 'clear'" @click="clear">{{ $t('شيل الترخيص') }}</UiButton>
          </div>
        </div>
        <div class="panel-body stack">
          <span class="label">{{ $t('سيرفر التراخيص') }}</span>
          <UiField :label="$t('العنوان')" :hint="$t('سيبه فاضي لو النسخة دي مش المفروض تكلّم حد. فاضي = مافيش أي اتصال بره الجهاز.')" v-slot="x">
            <UiInput :id="x.id" v-model="licensor" mono dir="ltr" placeholder="https://license.uplink" />
          </UiField>
          <div class="row" style="gap:8px">
            <UiButton :loading="busy === 'licensor'" @click="saveLicensor">{{ $t('حفظ العنوان') }}</UiButton>
            <UiButton variant="primary" :loading="busy === 'activate'" :disabled="!licensor.trim() || !key.trim()" @click="activate">{{ $t('فعّل من السيرفر') }}</UiButton>
            <UiButton v-if="d.licensor" variant="ghost" :loading="busy === 'refresh'" @click="refresh">{{ $t('جدّد دلوقتي') }}</UiButton>
          </div>
        </div>
      </section>

      <section class="panel">
        <div class="panel-head"><h2>{{ $t('سجل الترخيص') }}</h2></div>
        <div class="panel-body flush">
          <UiEmpty v-if="!d.events.length" :title="$t('لسه مافيش حاجة')" />
          <UiTable v-else :columns="eventCols" :rows="d.events" row-key="at">
            <template #cell-at="{ row }"><span class="sm">{{ fmtDate(row.at, true) }}</span></template>
            <template #cell-event="{ row }"><UiBadge :tone="row.event === 'rejected' ? 'danger' : row.event === 'expired' ? 'warn' : 'neutral'">{{ EVENT[row.event] || row.event }}</UiBadge></template>
            <template #cell-detail="{ row }"><span class="caption t-3">{{ row.license_id || '' }}<template v-if="row.detail && row.detail.reason"> · {{ row.detail.reason }}</template></span></template>
          </UiTable>
        </div>
      </section>
    </template>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { UiAlert, UiBadge, UiButton, UiEmpty, UiField, UiInput, UiSkeleton, UiTable, UiTextarea, fmtDate, toast } from '../../ui';
import { api, errText } from '../../api';
import { t } from '../../i18n';

const d = ref<any>(null); const loading = ref(true); const busy = ref('');
const key = ref(''); const licensor = ref('');

const EVENT: Record<string, string> = {
  installed: t('اتركّب'), activated: t('اتفعّل'), refreshed: t('اتجدّد'),
  rejected: t('اترفض'), expired: t('انتهى'), cleared: t('اتشال'), checked: t('اتراجع'),
};
const limitCols = [
  { key: 'label', label: t('الحد') },
  { key: 'used', label: t('المستخدم'), num: true, align: 'end' as const, width: '110px' },
  { key: 'cap', label: t('المسموح'), num: true, align: 'end' as const, width: '130px' },
  { key: 'state', label: '', width: '140px' },
];
const eventCols = [
  { key: 'at', label: t('امتى'), width: '170px' },
  { key: 'event', label: t('إيه اللي حصل'), width: '130px' },
  { key: 'detail', label: t('التفاصيل') },
];

const tone = computed(() => {
  const s = d.value?.state?.status;
  return s === 'ok' ? 'success' : s === 'grace' ? 'warn' : s === 'none' ? 'info' : 'danger';
});
const headline = computed(() => {
  const s = d.value?.state;
  if (!s) return '';
  if (s.unenforced && s.status === 'none') return t('النسخة دي مش بتتحقق من ترخيص');
  return { ok: t('الترخيص شغّال'), grace: t('الترخيص خلص — إحنا في مدة السماح'), expired: t('الترخيص خلص'), invalid: t('المفتاح مش مقبول'), none: t('مفيش ترخيص متركّب') }[s.status as string] || '';
});
const blurb = computed(() => (d.value?.state?.unenforced
  ? t('النسخة دي اتبنت من غير مفتاح تحقق، فهي مابتمنعش حاجة. ده وضع النسخة اللي عندك إنت — النسخ اللي بتتباع بيبقى فيها مفتاح UPLINK متحطوط وقت البناء.')
  : t('كل حاجة تمام.')));
const daysText = computed(() => {
  const n = d.value?.state?.days_left;
  return n === null || n === undefined ? '' : n >= 0 ? t('فاضل {0} يوم', [n]) : t('عدّى {0} يوم', [-n]);
});
const limitRows = computed(() => {
  const lim = d.value?.state?.limits || {}; const used = d.value?.used || {};
  return [
    { key: 'stores', label: t('المتاجر'), used: used.stores || 0, cap: Number(lim.stores || 0) },
    { key: 'branches', label: t('الفروع'), used: used.branches || 0, cap: Number(lim.branches || 0) },
    { key: 'registers', label: t('نقاط البيع'), used: used.registers || 0, cap: Number(lim.registers || 0) },
    { key: 'users', label: t('المستخدمين'), used: used.users || 0, cap: Number(lim.users || 0) },
  ];
});

async function load() {
  loading.value = true;
  try { d.value = await api.get('/api/v1/platform/license'); licensor.value = d.value.licensor || ''; }
  catch (e) { toast.error(errText(e)); } finally { loading.value = false; }
}
async function install() {
  busy.value = 'install';
  try { await api.put('/api/v1/platform/license', { key: key.value.trim() }); key.value = ''; toast.success(t('الترخيص اتركّب')); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function clear() {
  busy.value = 'clear';
  try { await api.del('/api/v1/platform/license'); toast.success(t('اتشال')); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function saveLicensor() {
  busy.value = 'licensor';
  try { await api.put('/api/v1/platform/license/licensor', { url: licensor.value.trim() }); toast.success(t('اتحفظ')); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function activate() {
  busy.value = 'activate';
  try { await api.post('/api/v1/platform/license/activate', { key: key.value.trim() }); key.value = ''; toast.success(t('اتفعّل')); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function refresh() {
  busy.value = 'refresh';
  try { await api.post('/api/v1/platform/license/refresh', {}); toast.success(t('اتجدّد')); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function copyToken() {
  try { await navigator.clipboard.writeText(d.value.token); toast.success(t('اتنسخ')); }
  catch { toast.error(t('المتصفح مارضيش ينسخ — حدّد النص بإيدك')); }
}
onMounted(load);
</script>
