<template>
  <div class="stack lg">
    <PageHeader :title="$t('الـ Webhooks')" :description="$t('خلّي نظامك التاني يعرف كل حاجة بتحصل في المحل، أول ما تحصل — من غير ما يسأل كل شوية.')">
      <template #actions>
        <UiButton v-if="can('api.manage')" variant="primary" icon="plus" @click="openNew">{{ $t('أضف عنوان') }}</UiButton>
      </template>
    </PageHeader>

    <UiSecret v-if="secret" :secret="secret" :title="$t('سر التوقيع بيتعرض مرة واحدة')"
              :text="$t('حطّه في نظامك عشان يتأكد إن الرسالة جاية مننا. مش محفوظ عندنا بشكل يتقرا، ومش هيتعرض تاني — لو ضاع، اعمل واحد جديد.')"
              @acknowledge="secret = ''" />

    <UiSkeleton v-if="loading" :lines="5" />
    <template v-else-if="d">
      <UiAlert v-if="d.endpoints.some((e: any) => e.status === 'dead')" tone="danger" :title="$t('في عنوان بطّل يرد')">
        {{ $t('فشل {0} مرة ورا بعض فوقّفناه. صلّحه وشغّله تاني من الجدول.', [d.rules.dead_after]) }}
      </UiAlert>

      <section class="panel">
        <div class="panel-head"><h2>{{ $t('العناوين') }}</h2></div>
        <div class="panel-body flush">
          <UiEmpty v-if="!d.endpoints.length" :title="$t('مفيش عناوين لسه')" :hint="$t('أضف عنوان HTTPS بتاع نظامك، واختار الأحداث اللي عايز تعرف بيها.')" />
          <UiTable v-else :columns="epCols" :rows="d.endpoints" row-key="id">
            <template #cell-url="{ row }">
              <span class="stack" style="gap:0">
                <strong class="mono ltr" style="text-align:start;word-break:break-all">{{ row.url }}</strong>
                <span class="caption t-3">{{ row.description || '' }}<template v-if="row.description"> · </template>{{ row.secret_hint }}</span>
              </span>
            </template>
            <template #cell-topics="{ row }"><span class="sm">{{ row.topics.length }}</span></template>
            <template #cell-status="{ row }"><UiBadge :tone="toneOf(row.status)" dot>{{ STATUS[row.status] || row.status }}</UiBadge></template>
            <template #cell-week="{ row }">
              <span class="sm"><span class="t-ok">{{ row.sent_7d }}</span> / <span :class="row.failed_7d ? 't-bad' : 't-3'">{{ row.failed_7d }}</span></span>
            </template>
            <template #cell-last="{ row }">
              <span class="sm t-3">{{ row.last_delivery_at ? fmtDate(row.last_delivery_at, true) : '—' }}<template v-if="row.last_status"> · {{ row.last_status }}</template></span>
            </template>
            <template #cell-act="{ row }">
              <span v-if="can('api.manage')" class="row" style="gap:4px;flex-wrap:wrap">
                <UiButton size="sm" variant="ghost" :loading="busy === 'test:' + row.id" :disabled="row.status !== 'active'" @click="testIt(row)">{{ $t('جرّب') }}</UiButton>
                <UiButton size="sm" variant="ghost" :loading="busy === 'toggle:' + row.id" @click="toggle(row)">{{ row.status === 'active' ? $t('أوقف') : $t('شغّل') }}</UiButton>
                <UiButton size="sm" variant="ghost" :loading="busy === 'rotate:' + row.id" @click="rotate(row)">{{ $t('سر جديد') }}</UiButton>
                <UiButton size="sm" variant="ghost" :loading="busy === 'del:' + row.id" @click="remove(row)">{{ $t('حذف') }}</UiButton>
              </span>
            </template>
          </UiTable>
        </div>
      </section>

      <section class="panel">
        <div class="panel-head">
          <h2>{{ $t('التسليمات') }}</h2>
          <span class="caption t-3">{{ $t('في الطابور {0} · اتبعت {1} · فشل {2} — آخر 7 أيام', [d.counts.queued, d.counts.sent_7d, d.counts.failed_7d]) }}</span>
        </div>
        <div class="panel-body row" style="gap:8px;flex-wrap:wrap">
          <UiSelect v-model="f.status" :options="statusOptions" style="min-width:160px" @update:modelValue="loadDeliveries" />
          <UiSelect v-model="f.topic" :options="topicOptions" style="min-width:200px" @update:modelValue="loadDeliveries" />
        </div>
        <div class="panel-body flush">
          <UiEmpty v-if="!deliveries.items.length" :title="$t('مفيش تسليمات لسه')" />
          <UiTable v-else :columns="dCols" :rows="deliveries.items" row-key="id" clickable @row-click="openDelivery">
            <template #cell-created_at="{ row }"><span class="sm">{{ fmtDate(row.created_at, true) }}</span></template>
            <template #cell-topic="{ row }"><span class="mono ltr sm">{{ row.topic }}</span><span class="caption t-3"> · #{{ row.seq }}</span></template>
            <template #cell-url="{ row }"><span class="sm mono ltr" style="word-break:break-all">{{ host(row.url) }}</span></template>
            <template #cell-status="{ row }">
              <UiBadge :tone="dTone(row.status)" dot>{{ DSTATUS[row.status] || row.status }}</UiBadge>
              <span class="caption t-3"> · {{ row.attempts }}/{{ d.rules.max_attempts }}</span>
            </template>
            <template #cell-result="{ row }"><span class="sm" :class="row.response_status >= 200 && row.response_status < 300 ? 't-ok' : 't-bad'">{{ row.response_status || row.error || '—' }}</span></template>
            <template #cell-act="{ row }">
              <UiButton v-if="can('api.manage') && (row.status === 'failed' || row.status === 'cancelled')" size="sm" variant="ghost" :loading="busy === 'retry:' + row.id" @click.stop="retry(row)">{{ $t('ابعتها تاني') }}</UiButton>
            </template>
          </UiTable>
          <div v-if="deliveries.total > deliveries.items.length" class="panel-body">
            <UiButton variant="ghost" @click="more">{{ $t('عرض المزيد') }}</UiButton>
          </div>
        </div>
      </section>

      <section class="panel">
        <div class="panel-head"><h2>{{ $t('إزاي تتأكد إن الرسالة مننا') }}</h2></div>
        <div class="panel-body stack">
          <p class="sm t-2">{{ $t('كل رسالة معاها ترويسة X-Uplink-Signature، وهي HMAC-SHA256 بالسر بتاع العنوان على النص: الطابع الزمني + نقطة + جسم الرسالة كما وصل. ارفض أي رسالة طابعها أقدم من 5 دقايق، واحفظ X-Uplink-Event-Id عشان لو وصلتك مرتين.') }}</p>
          <UiCopy :value="snippet" block />
          <p class="caption t-3">{{ $t('المحاولات: {0} على مدار حوالي 10 ساعات. مفيش ترتيب مضمون — رتّب بـ seq. مهلة الرد 5 ثواني، وأي رد 2xx يعتبر استلام.', [d.rules.max_attempts]) }}</p>
        </div>
      </section>
    </template>

    <UiDrawer :open="form.open" :title="$t('عنوان جديد')" :subtitle="$t('هنبعت له الأحداث اللي تختارها، موقّعة.')" @close="form.open = false">
      <div class="stack">
        <UiField :label="$t('العنوان (HTTPS)')" :hint="$t('لازم يبدأ بـ https:// ويكون على الإنترنت — مش على الشبكة الداخلية.')" v-slot="x">
          <UiInput :id="x.id" v-model="form.url" mono dir="ltr" placeholder="https://example.com/uplink/webhook" />
        </UiField>
        <UiField :label="$t('وصف (اختياري)')" v-slot="x"><UiInput :id="x.id" v-model="form.description" :placeholder="$t('مثلاً: نظام الحسابات')" /></UiField>
        <div class="stack sm-gap">
          <span class="label">{{ $t('الأحداث') }}</span>
          <label v-for="tp in d?.topics || []" :key="tp.key" class="row" style="gap:8px;align-items:flex-start">
            <input type="checkbox" :value="tp.key" v-model="form.topics" :disabled="!tp.module_on || !tp.allowed" />
            <span class="stack" style="gap:0">
              <span>{{ tp.ar }}</span>
              <span class="caption t-3 mono ltr">{{ tp.key }}<template v-if="!tp.module_on"> · {{ $t('الخاصية دي مقفولة في المحل') }}</template><template v-else-if="!tp.allowed"> · {{ $t('مش من صلاحياتك') }}</template></span>
            </span>
          </label>
        </div>
      </div>
      <template #footer>
        <UiButton variant="primary" :loading="busy === 'new'" :disabled="!form.url.trim() || !form.topics.length" @click="create">{{ $t('احفظ العنوان') }}</UiButton>
        <UiButton variant="ghost" @click="form.open = false">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiDrawer>

    <UiDrawer :open="!!sel" :title="$t('تفاصيل التسليم')" :subtitle="sel ? sel.topic + ' · #' + sel.event.seq : ''" width="560px" @close="sel = null">
      <div v-if="sel" class="stack">
        <dl class="kv">
          <dt>{{ $t('العنوان') }}</dt><dd class="mono ltr" style="word-break:break-all">{{ sel.url }}</dd>
          <dt>{{ $t('الحالة') }}</dt><dd>{{ DSTATUS[sel.status] || sel.status }} · {{ sel.attempts }}/{{ d?.rules.max_attempts }}</dd>
          <dt>{{ $t('آخر رد') }}</dt><dd>{{ sel.response_status || sel.error || '—' }}<template v-if="sel.response_ms"> · {{ sel.response_ms }}ms</template></dd>
          <dt v-if="sel.next_attempt_at && sel.status === 'queued'">{{ $t('المحاولة الجاية') }}</dt><dd v-if="sel.next_attempt_at && sel.status === 'queued'">{{ fmtDate(sel.next_attempt_at, true) }}</dd>
        </dl>
        <div class="stack sm-gap">
          <span class="label">{{ $t('الترويسات المرسلة') }}</span>
          <span class="caption mono ltr t-3">{{ sel.headers.join(', ') }}</span>
        </div>
        <div class="stack sm-gap">
          <span class="label">{{ $t('المحتوى (زي ما اتبعت)') }}</span>
          <UiAlert v-if="sel.payload_hidden" tone="neutral">{{ $t('المحتوى ده من صلاحية مش معاك — بتشوف حالة التسليم بس.') }}</UiAlert>
          <pre v-else class="mono ltr sm" style="white-space:pre-wrap;word-break:break-all;background:var(--tile-2);padding:12px;border-radius:var(--r-md);margin:0">{{ JSON.stringify(sel.event, null, 2) }}</pre>
        </div>
      </div>
    </UiDrawer>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiAlert, UiBadge, UiButton, UiCopy, UiDrawer, UiEmpty, UiField, UiInput, UiSecret, UiSelect, UiSkeleton, UiTable, confirm, fmtDate, toast } from '../../ui';
import { api, errText, qs as query } from '../../api';
import { can } from '../session';
import { t } from '../../i18n';

const d = ref<any>(null); const loading = ref(true); const busy = ref(''); const secret = ref('');
const deliveries = ref<{ items: any[]; total: number }>({ items: [], total: 0 });
const f = reactive({ status: '', topic: '', limit: 30 });
const sel = ref<any>(null);
const form = reactive({ open: false, url: '', description: '', topics: [] as string[] });

const STATUS: Record<string, string> = { active: t('شغّال'), paused: t('موقوف'), dead: t('بطّل يرد'), deleted: t('محذوف') };
const DSTATUS: Record<string, string> = { queued: t('في الطابور'), sending: t('بيتبعت'), sent: t('اتبعت'), failed: t('فشل'), cancelled: t('اتلغى') };
const toneOf = (s: string) => (s === 'active' ? 'success' : s === 'paused' ? 'warning' : 'danger');
const dTone = (s: string) => (s === 'sent' ? 'success' : s === 'failed' ? 'danger' : s === 'cancelled' ? 'neutral' : 'warning');
const host = (u: string) => { try { return new URL(u).host; } catch { return u; } };

const epCols = [
  { key: 'url', label: t('العنوان') },
  { key: 'topics', label: t('أحداث'), width: '70px', num: true },
  { key: 'status', label: t('الحالة'), width: '120px' },
  { key: 'week', label: t('اتبعت / فشل'), width: '110px' },
  { key: 'last', label: t('آخر تسليم'), width: '190px' },
  { key: 'act', label: '', width: '260px' },
];
const dCols = [
  { key: 'created_at', label: t('امتى'), width: '160px' },
  { key: 'topic', label: t('الحدث'), width: '220px' },
  { key: 'url', label: t('إلى') },
  { key: 'status', label: t('الحالة'), width: '150px' },
  { key: 'result', label: t('الرد'), width: '110px' },
  { key: 'act', label: '', width: '110px' },
];
const statusOptions = computed(() => [{ value: '', label: t('كل الحالات') }, ...Object.entries(DSTATUS).map(([value, label]) => ({ value, label }))]);
const topicOptions = computed(() => [{ value: '', label: t('كل الأحداث') }, ...(d.value?.topics || []).map((x: any) => ({ value: x.key, label: x.ar }))]);
const snippet = computed(() => `const expected = 'sha256=' + crypto.createHmac('sha256', SECRET).update(req.headers['x-uplink-timestamp'] + '.' + rawBody).digest('hex');\nif (expected !== req.headers['x-uplink-signature']) return res.status(401).end();`);

async function load() {
  loading.value = true;
  try { d.value = await api.get('/api/v1/webhooks'); await loadDeliveries(); }
  catch (e) { toast.error(errText(e)); } finally { loading.value = false; }
}
async function loadDeliveries() {
  try { deliveries.value = await api.get('/api/v1/webhooks/deliveries' + query({ status: f.status || undefined, topic: f.topic || undefined, limit: f.limit })); }
  catch (e) { toast.error(errText(e)); }
}
async function more() { f.limit += 30; await loadDeliveries(); }
function openNew() { form.url = ''; form.description = ''; form.topics = []; form.open = true; }
async function run(name: string, fn: () => Promise<any>, done?: string) {
  busy.value = name;
  try { await fn(); if (done) toast.success(done); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
const create = () => run('new', async () => {
  const r = await api.post('/api/v1/webhooks/endpoints', { url: form.url.trim(), description: form.description.trim() || null, topics: form.topics });
  secret.value = r.secret; form.open = false;
});
const toggle = (row: any) => run(`toggle:${row.id}`, () => api.put(`/api/v1/webhooks/endpoints/${row.id}`, { status: row.status === 'active' ? 'paused' : 'active' }), t('اتحفظ'));
const testIt = (row: any) => run(`test:${row.id}`, () => api.post(`/api/v1/webhooks/endpoints/${row.id}/test`, {}), t('اتحطت في الطابور — بص على التسليمات بعد ثواني'));
const rotate = async (row: any) => {
  if (!(await confirm({ title: t('سر جديد؟'), message: t('السر القديم هيبطّل يشتغل فورًا، ونظامك لازم يتحدّث بالجديد.'), danger: true }))) return;
  await run(`rotate:${row.id}`, async () => { const r = await api.post(`/api/v1/webhooks/endpoints/${row.id}/rotate-secret`, {}); secret.value = r.secret; });
};
const remove = async (row: any) => {
  if (!(await confirm({ title: t('حذف العنوان؟'), message: t('اللي في الطابور هيتلغى، والسجل هيفضل زي ما هو.'), danger: true }))) return;
  await run(`del:${row.id}`, () => api.del(`/api/v1/webhooks/endpoints/${row.id}`), t('اتحذف'));
};
const retry = (row: any) => run(`retry:${row.id}`, () => api.post(`/api/v1/webhooks/deliveries/${row.id}/retry`, {}), t('رجعت للطابور'));
async function openDelivery(row: any) {
  try { sel.value = await api.get(`/api/v1/webhooks/deliveries/${row.id}`); }
  catch (e) { toast.error(errText(e)); }
}
onMounted(load);
</script>
