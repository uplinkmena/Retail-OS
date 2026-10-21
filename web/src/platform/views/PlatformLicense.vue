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
          <span v-if="d.state.read_only" class="sm">{{ $t('الترخيص اتسحب بقرار، والنظام دلوقتي للقراءة بس — الأرقام والتقارير والنسخ الاحتياطي شغّالين.') }}</span>
        </div>
      </UiAlert>

      <section class="panel">
        <div class="panel-head"><h2>{{ $t('ترخيص النسخة') }}</h2></div>
        <div class="panel-body">
          <dl class="kv">
            <dt>{{ $t('العميل') }}</dt><dd>{{ d.state.customer || '—' }}</dd>
            <dt>{{ $t('رقم الترخيص') }}</dt><dd class="mono ltr">{{ d.state.license_id || '—' }}</dd>
            <dt>{{ $t('مصدره') }}</dt><dd>{{ d.state.source ? (SOURCE[d.state.source] || d.state.source) : '—' }}</dd>
            <dt>{{ $t('الباقة') }}</dt><dd>{{ d.state.plan || '—' }}</dd>
            <dt>{{ $t('اتعمل في') }}</dt><dd>{{ d.state.issued_at ? fmtDate(d.state.issued_at) : '—' }}</dd>
            <dt>{{ $t('بينتهي في') }}</dt>
            <dd>{{ d.state.expires_at ? fmtDate(d.state.expires_at) : $t('مابينتهيش') }}<span v-if="d.state.days_left !== null && d.state.days_left !== undefined" class="t-3"> · {{ daysText }}</span></dd>
            <dt v-if="d.state.renew_by">{{ $t('يتجدّد قبل') }}</dt><dd v-if="d.state.renew_by">{{ fmtDate(d.state.renew_by, true) }}</dd>
            <dt>{{ $t('رقم التركيب') }}</dt><dd class="mono ltr">{{ d.fingerprint }}</dd>
          </dl>
        </div>
        <div class="panel-body flush">
          <UiTable :columns="limitCols" :rows="limitRows" row-key="key">
            <template #cell-used="{ row }"><span class="num">{{ row.used }}</span></template>
            <template #cell-cap="{ row }"><span class="num">{{ row.cap || $t('من غير حد') }}</span></template>
            <template #cell-state="{ row }">
              <UiBadge :tone="row.cap && row.used >= row.cap ? 'danger' : row.cap && row.used >= row.cap - 1 ? 'warning' : 'neutral'" dot>
                {{ row.cap ? (row.used >= row.cap ? $t('وصل الحد') : $t('فاضل {0}', [row.cap - row.used])) : $t('مفتوح') }}
              </UiBadge>
            </template>
          </UiTable>
        </div>
      </section>

      <section class="panel">
        <div class="panel-head"><h2>{{ $t('مركز التحكم') }}</h2></div>
        <div class="panel-body stack">
          <UiAlert tone="info">
            {{ $t('مركز التحكم هو اللي بيصدر التراخيص لكل أنظمة UPLINKO. النسخة بتشيل المفتاح العام بس وبتتحقق من الترخيص على الجهاز نفسه — الاتصال بيجدّد الترخيص ويبلّغ لو اتسحب، ومن غيره النظام بيفضل شغّال بالترخيص اللي معاه.') }}
          </UiAlert>
          <div class="form-grid">
            <UiField :label="$t('عنوان مركز التحكم')" v-slot="x">
              <UiInput :id="x.id" v-model="cc.url" mono dir="ltr" placeholder="https://control.uplink" />
            </UiField>
            <UiField :label="$t('مفتاح النظام')" :hint="d.control_center.has_key ? $t('محفوظ. سيبه فاضي عشان يفضل زي ما هو.') : $t('المفتاح اللي مركز التحكم أصدره للمنتج ده (بيبدأ بـ ucc_sys_).')" v-slot="x">
              <UiInput :id="x.id" v-model="ccKey" type="password" dir="ltr" :placeholder="d.control_center.has_key ? '••••••••' : ''" />
            </UiField>
          </div>
          <div class="row" style="gap:8px;align-items:center">
            <UiButton :loading="busy === 'cc'" @click="saveCc">{{ $t('حفظ') }}</UiButton>
            <UiButton variant="ghost" :loading="busy === 'check'" :disabled="!d.control_center.has_key && !ccKey" @click="checkCc">{{ $t('تأكد من الاتصال') }}</UiButton>
            <span v-if="ccResult" class="caption" :class="ccResult.ok ? 't-ok' : 't-bad'">{{ ccResult.text }}</span>
          </div>
        </div>
      </section>

      <UiAlert v-if="d.update && d.update.latest" tone="info" :title="$t('في نسخة أحدث: {0}', [d.update.latest])">
        <div class="stack sm-gap">
          <span>{{ $t('النسخة الشغّالة دلوقتي {0}. التحديث بيتعمل بإيد بني آدم بعد نسخة احتياطية، ومعاه طريق رجوع — مافيش حاجة بتتحدّث لوحدها بالليل.', [d.update.current]) }}</span>
          <code class="mono ltr sm">cd deploy/onprem &amp;&amp; ./update.sh</code>
        </div>
      </UiAlert>

      <section class="panel">
        <div class="panel-head"><h2>{{ $t('تركيب ترخيص') }}</h2></div>
        <div class="panel-body stack">
          <UiAlert tone="info">
            {{ $t('في طريقتين: تلزق المفتاح الموقّع هنا على طول — وده بيشتغل حتى لو الجهاز مش على النت خالص — أو تكتب مفتاح العميل القصير وتضغط «فعّل من مركز التحكم»، وساعتها بيجيب الترخيص لوحده ويجدّده.') }}
          </UiAlert>
          <UiField :label="$t('يخص')" :hint="$t('سيبه على «النسخة كلها» لو ده أول ترخيص — الفرع والمتجر مابيتعملوش من غير ترخيص.')" v-slot="x">
            <UiSelect :id="x.id" v-model="target" :options="targets" />
          </UiField>
          <UiField :label="$t('مفتاح الترخيص')" :hint="$t('نص طويل بيبدأ بـ ULC1 أو eyJ — الصقه كله. أو مفتاح العميل القصير للتفعيل.')" v-slot="x">
            <UiTextarea :id="x.id" v-model="key" mono :rows="4" placeholder="ULC1.eyJ2IjoxLCJraWQiOiJrMSIs..." />
          </UiField>
          <div class="row" style="gap:8px">
            <UiButton variant="primary" :loading="busy === 'install'" :disabled="!key.trim()" @click="install">{{ $t('ركّب المفتاح') }}</UiButton>
            <UiButton :loading="busy === 'activate'" :disabled="!key.trim() || !d.control_center.has_key" @click="activate">{{ $t('فعّل من مركز التحكم') }}</UiButton>
            <UiButton v-if="hasLease" variant="ghost" :loading="busy === 'renew'" @click="renew">{{ $t('جدّد دلوقتي') }}</UiButton>
            <UiButton v-if="d.token" variant="ghost" @click="copyToken">{{ $t('انسخ المفتاح المركّب') }}</UiButton>
            <UiButton v-if="d.token" variant="ghost" :loading="busy === 'clear'" @click="clear">{{ $t('شيل الترخيص') }}</UiButton>
          </div>
        </div>
      </section>

      <section class="panel">
        <div class="panel-head"><h2>{{ $t('تراخيص المتاجر') }}</h2></div>
        <div class="panel-body flush">
          <UiEmpty v-if="!d.stores.length" :title="$t('مفيش متاجر لسه')" />
          <UiTable v-else :columns="storeCols" :rows="d.stores" row-key="id">
            <template #cell-name="{ row }">
              <span class="stack" style="gap:0">
                <strong>{{ row.name }}</strong>
                <span class="caption t-3 mono ltr">{{ row.code }}</span>
              </span>
            </template>
            <template #cell-license_code="{ row }">
              <span v-if="row.license_code" class="mono ltr">{{ row.license_code }}</span>
              <span v-else class="t-3">{{ $t('ماشي بترخيص النسخة') }}</span>
            </template>
            <template #cell-mode="{ row }">
              <UiBadge v-if="row.mode" :tone="modeTone(row.mode)" dot>{{ MODE[row.mode] || row.mode }}</UiBadge>
              <span v-else class="t-3">—</span>
            </template>
            <template #cell-expires_at="{ row }"><span class="sm">{{ row.expires_at ? fmtDate(row.expires_at) : '—' }}</span></template>
            <template #cell-act="{ row }">
              <UiButton v-if="row.license_code" size="sm" variant="ghost" :loading="busy === 'renew:' + row.id" @click="renewStore(row)">{{ $t('جدّد') }}</UiButton>
            </template>
          </UiTable>
        </div>
      </section>

      <section class="panel">
        <div class="panel-head"><h2>{{ $t('سجل الترخيص') }}</h2></div>
        <div class="panel-body flush">
          <UiEmpty v-if="!d.events.length" :title="$t('لسه مافيش حاجة')" />
          <UiTable v-else :columns="eventCols" :rows="d.events" row-key="at">
            <template #cell-at="{ row }"><span class="sm">{{ fmtDate(row.at, true) }}</span></template>
            <template #cell-event="{ row }"><UiBadge :tone="row.event === 'rejected' ? 'danger' : row.event === 'expired' ? 'warning' : 'neutral'">{{ EVENT[row.event] || row.event }}</UiBadge></template>
            <template #cell-detail="{ row }"><span class="caption t-3">{{ row.license_id || '' }}<template v-if="row.detail && row.detail.reason"> · {{ row.detail.reason }}</template></span></template>
          </UiTable>
        </div>
      </section>
    </template>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { UiAlert, UiBadge, UiButton, UiEmpty, UiField, UiInput, UiSelect, UiSkeleton, UiTable, UiTextarea, fmtDate, toast } from '../../ui';
import { api, errText, qs as query } from '../../api';
import { t } from '../../i18n';

const d = ref<any>(null); const loading = ref(true); const busy = ref('');
const key = ref(''); const target = ref(''); const ccKey = ref('');
const cc = ref<any>({ url: '' });
const ccResult = ref<any>(null);

const EVENT: Record<string, string> = {
  installed: t('اتركّب'), activated: t('اتفعّل'), refreshed: t('اتجدّد'),
  rejected: t('اترفض'), expired: t('انتهى'), cleared: t('اتشال'), checked: t('اتراجع'),
};
const MODE: Record<string, string> = {
  full: t('شغّال'), grace: t('سماح'), offline_grace: t('محتاج تجديد'), restricted: t('بيبيع بس'),
  read_only: t('قراءة بس'), suspended: t('موقوف'), blocked: t('مرفوض'), unenforced: t('مش متحقق'),
};
const SOURCE: Record<string, string> = { key: t('مفتاح مكتوب'), 'control-center': t('مركز التحكم') };
const modeTone = (m: string) => (m === 'full' ? 'success' : m === 'grace' || m === 'offline_grace' ? 'warning' : 'danger');

const limitCols = [
  { key: 'label', label: t('الحد') },
  { key: 'used', label: t('المستخدم'), num: true, align: 'end' as const, width: '110px' },
  { key: 'cap', label: t('المسموح'), num: true, align: 'end' as const, width: '130px' },
  { key: 'state', label: '', width: '140px' },
];
const storeCols = [
  { key: 'name', label: t('المتجر') },
  { key: 'license_code', label: t('رقم الترخيص'), width: '200px' },
  { key: 'mode', label: t('الحالة'), width: '130px' },
  { key: 'expires_at', label: t('بينتهي'), width: '130px' },
  { key: 'act', label: '', width: '90px' },
];
const eventCols = [
  { key: 'at', label: t('امتى'), width: '170px' },
  { key: 'event', label: t('إيه اللي حصل'), width: '130px' },
  { key: 'detail', label: t('التفاصيل') },
];

const targets = computed(() => [{ value: '', label: t('النسخة كلها') }, ...(d.value?.stores || []).map((s: any) => ({ value: s.id, label: s.name }))]);
const hasLease = computed(() => d.value?.state?.format === 'ulc1');
const tone = computed(() => {
  const m = d.value?.state?.mode;
  return m === 'full' ? 'success' : m === 'grace' || m === 'offline_grace' ? 'warning' : m === 'unenforced' ? 'info' : 'danger';
});
const headline = computed(() => {
  const s = d.value?.state;
  if (!s) return '';
  if (s.unenforced) return t('النسخة دي مش بتتحقق من ترخيص');
  if (s.status === 'none') return t('مفيش ترخيص متركّب');
  return MODE[s.mode] ? `${t('الترخيص')}: ${MODE[s.mode]}` : '';
});
const blurb = computed(() => (d.value?.state?.unenforced
  ? t('النسخة دي اتبنت من غير مفتاح تحقق ومش مربوطة بمركز التحكم، فهي مابتمنعش حاجة. النسخ اللي بتتباع بيبقى فيها مفتاح UPLINKO متحطوط وقت البناء أو مربوطة بمركز التحكم.')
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
  try {
    d.value = await api.get('/api/v1/platform/license');
    cc.value = { url: d.value.control_center.url || '' };
  } catch (e) { toast.error(errText(e)); } finally { loading.value = false; }
}
const scope = () => (target.value ? { tenant_id: target.value } : {});
async function run(name: string, fn: () => Promise<any>, done: string) {
  busy.value = name;
  try { await fn(); toast.success(done); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
const install = () => run('install', async () => { await api.put('/api/v1/platform/license', { key: key.value.trim(), ...scope() }); key.value = ''; }, t('الترخيص اتركّب'));
const activate = () => run('activate', async () => { await api.post('/api/v1/platform/license/activate', { key: key.value.trim(), ...scope() }); key.value = ''; }, t('اتفعّل'));
const renew = () => run('renew', () => api.post('/api/v1/platform/license/renew', scope()), t('اتجدّد'));
const renewStore = (row: any) => run(`renew:${row.id}`, () => api.post('/api/v1/platform/license/renew', { tenant_id: row.id }), t('اتجدّد'));
const clear = () => run('clear', () => api.del('/api/v1/platform/license' + query(scope())), t('اتشال'));
const saveCc = () => run('cc', async () => {
  await api.put('/api/v1/platform/license/control-center', { url: cc.value.url.trim(), key: ccKey.value ? ccKey.value : null });
  ccKey.value = '';
}, t('اتحفظ'));

async function checkCc() {
  busy.value = 'check'; ccResult.value = null;
  try {
    const r = await api.post('/api/v1/platform/license/control-center/check', {});
    ccResult.value = { ok: true, text: t('متصل: {0} · مفاتيح: {1}', [r.system?.slug || '—', (r.keys || []).length]) };
  } catch (e) { ccResult.value = { ok: false, text: errText(e) }; } finally { busy.value = ''; }
}
async function copyToken() {
  try { await navigator.clipboard.writeText(d.value.token); toast.success(t('اتنسخ')); }
  catch { toast.error(t('المتصفح مارضيش ينسخ — حدّد النص بإيدك')); }
}
onMounted(load);
</script>
