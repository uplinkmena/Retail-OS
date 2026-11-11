<template>
  <div class="stack lg">
    <PageHeader :title="doc?.code || $t('الجرد')" :description="doc ? `${doc.name || ''} ${doc.warehouse_name}`.trim() : ''">
      <template #status><UiBadge v-if="doc" :tone="DOC_TONE[doc.status]">{{ DOC_STATUS[doc.status] || doc.status }}</UiBadge></template>
      <template #actions>
        <template v-if="open">
          <UiButton variant="primary" icon="check" :loading="busy" :disabled="!summary?.counted" @click="post">{{ $t('تسجيل الفروق') }}</UiButton>
          <UiButton icon="download" @click="sheet">{{ $t('ورقة الجرد') }}</UiButton>
          <label class="ui-btn secondary"><UiIcon name="upload" :size="16" />{{ $t('رفع ورقة متعبّاة') }}<input type="file" accept=".csv,text/csv" class="sr-only" @change="importSheet" /></label>
          <UiButton variant="ghost" icon="trash" @click="cancelDoc">{{ $t('إلغاء الجرد') }}</UiButton>
        </template>
      </template>
    </PageHeader>

    <UiError v-if="error" @retry="load" />
    <UiSkeleton v-else-if="loading" :lines="8" />
    <template v-else-if="doc">
      <div class="grid auto-4">
        <UiStat :label="$t('أصناف الورقة')" :value="summary.lines" />
        <UiStat :label="$t('اتعدّ')" :value="`${summary.counted}`" :hint="$t('فاضل {0}', [summary.lines - summary.counted])" />
        <UiStat :label="$t('فرق الكمية')" :value="fmtSigned(summary.diff_qty)" :tone="Number(summary.diff_qty) < 0 ? 'danger' : Number(summary.diff_qty) > 0 ? 'success' : undefined" />
        <UiStat v-if="showCost" :label="$t('فرق القيمة')" :value="fmtMoney(summary.diff_value, currency)" :tone="Number(summary.diff_value) < 0 ? 'danger' : undefined" />
      </div>

      <section v-if="open" class="panel">
        <div class="panel-body stack sm-gap">
          <div class="hstack">
            <UiInput ref="scanBox" v-model="scan" icon="barcode" class="grow" :placeholder="$t('امسح الباركود، الكمية بتزيد واحد')" :disabled="busy" @enter="doScan" />
            <UiInput v-model.number="scanQty" type="number" min="0" step="0.001" style="max-width:110px" :aria-label="$t('الكمية')" />
            <UiSelect v-model="scanMode" :options="[{ value: 'add', label: $t('يزوّد') }, { value: 'set', label: $t('يحدد') }]" style="max-width:120px" />
            <UiButton icon="camera" variant="outline" @click="camOpen = true">{{ $t('بالكاميرا') }}</UiButton>
          </div>
          <p v-if="lastScan" class="sm"><strong>{{ lastScan.name }}</strong> — {{ $t('العدد دلوقتي {0}', [fmtNum(lastScan.counted, 3)]) }} <span class="caption t-3">({{ $t('النظام يقول {0}', [fmtNum(lastScan.on_hand, 3)]) }})</span></p>
        </div>
      </section>

      <CameraScanner :open="camOpen" :feedback="camFeedback" @close="camOpen = false" @code="camCode" />
      <section class="panel">
        <div class="panel-head wrap">
          <UiInput v-model="f.q" icon="search" class="grow" :placeholder="$t('ابحث في الورقة')" @enter="reload" />
          <UiTabs v-model="f.filter" :tabs="filterTabs" />
        </div>
        <div class="panel-body flush">
          <UiTable :columns="columns" :rows="lines" :loading="listLoading" row-key="id">
            <template #cell-name="{ row }">
              <span class="hstack">
                <ProductThumb :src="row.thumb" :name="row.name" size="sm" />
                <span class="stack" style="gap:0"><strong class="sm">{{ row.name }}<span v-if="row.variant_name" class="t-2"> — {{ row.variant_name }}</span></strong><span class="caption t-3 mono ltr" style="text-align:start">{{ row.sku || '—' }}</span></span>
              </span>
            </template>
            <template #cell-on_hand="{ row }"><span class="num">{{ fmtNum(row.on_hand, 3) }}</span><span class="caption t-3 unit">{{ row.unit_symbol }}</span></template>
            <template #cell-counted="{ row }">
              <input v-if="open" class="ui-control mono count-in" type="number" min="0" :step="row.allows_decimal ? '0.001' : '1'" :value="row.counted" @change="setCounted(row, ($event.target as HTMLInputElement).value)" />
              <span v-else class="num">{{ row.counted === null ? '—' : fmtNum(row.counted, 3) }}</span>
            </template>
            <template #cell-diff="{ row }">
              <span v-if="row.counted === null" class="t-3">—</span>
              <span v-else class="num pm" :class="diff(row) < 0 ? 't-bad' : diff(row) > 0 ? 't-ok' : 't-3'">{{ fmtSigned(diff(row)) }}</span>
            </template>
            <template #empty><UiEmpty icon="layers" :title="$t('مفيش أصناف')" :text="$t('غيّر الفلتر أو البحث.')" /></template>
          </UiTable>
        </div>
        <div class="panel-foot">
          <span class="caption t-3">{{ $t('{0} صنف', [total]) }}</span>
          <UiPagination :offset="offset" :limit="limit" :count="lines.length" :total="total" @change="(o: number) => { offset = o; reload(); }" />
        </div>
      </section>

      <UiAlert v-if="problems.length" tone="warning" :title="$t('{0} سطر في الملف مااتقرأش', [problems.length])">
        <ul class="sm"><li v-for="(p, i) in problems.slice(0, 8)" :key="i">{{ $t('سطر {0}: {1}', [p.row, p.message]) }}</li></ul>
      </UiAlert>
    </template>
  </div>
</template>
<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import ProductThumb from '../components/ProductThumb.vue';
import CameraScanner from '../components/CameraScanner.vue';
import { UiButton, UiInput, UiSelect, UiTable, UiTabs, UiBadge, UiIcon, UiStat, UiPagination, UiEmpty, UiAlert, UiError, UiSkeleton, fmtNum, fmtMoney, fmtSigned, toast, confirm } from '../../ui';
import { api, errText, qs } from '../../api';
import { can } from '../session';
import { useQueryState } from '../../shell/useQuery';
import { me } from '../session';
import { DOC_STATUS, DOC_TONE } from '../labels';
import { t } from '../../i18n';

const route = useRoute(); const router = useRouter();
const f = useQueryState({ filter: 'all', q: '' });
const doc = ref<any>(null); const lines = ref<any[]>([]); const summary = ref<any>({ lines: 0, counted: 0, diff_qty: 0, diff_value: 0 });
const total = ref(0); const limit = 100; const offset = ref(0);
const loading = ref(true); const listLoading = ref(false); const busy = ref(false); const error = ref<any>(null);
const camOpen = ref(false); const camFeedback = ref<any>(null);
const scan = ref(''); const scanQty = ref(1); const scanMode = ref<'add' | 'set'>('add'); const lastScan = ref<any>(null);
const problems = ref<any[]>([]); const scanBox = ref<any>(null);
const open = computed(() => doc.value?.status === 'open');
const showCost = computed(() => can('product.cost'));
const currency = computed(() => me.value?.tenant.currency || 'EGP');
const filterTabs = computed(() => [{ key: 'all', label: t('الكل') }, { key: 'todo', label: t('لسه') }, { key: 'counted', label: t('اتعدّ') }, { key: 'diff', label: t('فيه فرق') }]);
const columns = computed(() => [
  { key: 'name', label: t('الصنف') },
  { key: 'on_hand', label: t('النظام يقول'), num: true, align: 'end' as const, width: '130px' },
  { key: 'counted', label: t('العدد الفعلي'), align: 'end' as const, width: '130px' },
  { key: 'diff', label: t('الفرق'), num: true, align: 'end' as const, width: '100px' },
]);
const diff = (r: any) => (r.counted === null ? 0 : Number(r.counted) - Number(r.on_hand));

async function load() {
  error.value = null; loading.value = true;
  try { await reload(); } catch (e) { error.value = e; } finally { loading.value = false; }
}
async function reload() {
  listLoading.value = true;
  try {
    const r = await api.get(`/api/v1/inventory/counts/${route.params.id}` + qs({ ...f.value, limit, offset: offset.value }));
    doc.value = r.doc; lines.value = r.lines; total.value = r.total; summary.value = r.summary;
  } finally { listLoading.value = false; }
}
async function setCounted(row: any, value: string) {
  const counted = value === '' ? null : Number(value);
  try {
    await api.put(`/api/v1/inventory/counts/${route.params.id}/lines`, { lines: [{ line_id: row.id, counted }] });
    row.counted = counted;
    await refreshSummary();
  } catch (e) { toast.error(errText(e)); }
}
/** A code from the camera counts exactly like one from the scanner gun, and says back what it found. */
async function camCode(code: string) {
  scan.value = code;
  await doScan();
  camFeedback.value = lastScan.value && !scan.value ? { title: lastScan.value.name, detail: t('العدد دلوقتي {0}', [fmtNum(lastScan.value.counted, 3)]) } : { title: code, detail: t('الباركود ده مش متسجل على صنف') };
  scan.value = '';
}
async function doScan() {
  const code = scan.value.trim();
  if (!code) return;
  busy.value = true;
  try {
    const r = await api.post(`/api/v1/inventory/counts/${route.params.id}/scan`, { code, qty: scanQty.value, mode: scanMode.value });
    lastScan.value = { name: r.variant_name ? `${r.name} — ${r.variant_name}` : r.name, counted: r.counted, on_hand: r.on_hand };
    const hit = lines.value.find((l) => l.id === r.id);
    if (hit) hit.counted = r.counted;
    scan.value = ''; scanQty.value = 1;
    await refreshSummary();
    nextTick(() => scanBox.value?.$el?.querySelector('input')?.focus());
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
async function refreshSummary() {
  const r = await api.get(`/api/v1/inventory/counts/${route.params.id}` + qs({ limit: 1, offset: 0 }));
  summary.value = r.summary; doc.value = r.doc;
}
async function post() {
  const ok = await confirm({
    title: t('تسجيل فروق الجرد؟'),
    message: t('{0} صنف اتعدّوا، والفرق {1}. الرصيد هيتعدّل والفروق هتتسجل في دفتر الحركة.', [summary.value.counted, fmtSigned(summary.value.diff_qty)]),
    confirmLabel: t('تسجيل'),
  });
  if (!ok) return;
  busy.value = true;
  try { const r = await api.post(`/api/v1/inventory/counts/${route.params.id}/post`); toast.success(t('اتسجل الجرد، الفرق {0}', [fmtSigned(r.diff_qty)])); await reload(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
async function cancelDoc() {
  if (!(await confirm({ title: t('إلغاء الجرد؟'), message: t('الأعداد اللي اتكتبت هتتلغي ومش هيتعدّل أي رصيد.'), confirmLabel: t('إلغاء الجرد'), danger: true }))) return;
  try { await api.post(`/api/v1/inventory/counts/${route.params.id}/cancel`); toast.success(t('اتلغى')); router.push('/stock/counts'); } catch (e) { toast.error(errText(e)); }
}
function sheet() { window.location.href = `/api/v1/inventory/counts/${route.params.id}/sheet.csv`; }
async function importSheet(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  busy.value = true; problems.value = [];
  try {
    const text = await file.text();
    const r = await fetch(`/api/v1/inventory/counts/${route.params.id}/import`, { method: 'POST', headers: { 'Content-Type': 'text/csv' }, body: text, credentials: 'same-origin' });
    const data = await r.json();
    if (!r.ok) throw new Error(data.message_ar || data.message);
    problems.value = data.problems || [];
    toast.success(t('اتقرا {0} سطر', [data.updated]));
    await reload();
  } catch (err: any) { toast.error(err.message || errText(err)); } finally { busy.value = false; input.value = ''; }
}
watch(() => [f.value.filter, f.value.q], () => { offset.value = 0; reload(); });
onMounted(load);
</script>
<style>
.count-in{width:110px;text-align:end}
</style>
