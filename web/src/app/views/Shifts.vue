<template>
  <div class="stack lg">
    <PageHeader :title="$t('الورديات والخزنة')" :description="$t('كل درج بيتفتح برصيد افتتاحي، وبيتغذى من مبيعات الكاش، وآخر الوردية بيتعدّ. الفرق بين المعدود والمتوقع بيتسجل باسم اللي قفلها.')" />

    <section class="panel">
      <UiTabs v-model="f.status" :tabs="statusTabs" />
      <div class="panel-body flush">
        <UiTable :columns="columns" :rows="items" :loading="loading" row-key="id" :clickable="can('cash.shift')" @row-click="(r: any) => (openId = r.id)">
          <template #cell-code="{ row }">
            <span class="stack" style="gap:0">
              <strong class="mono ltr" style="text-align:start">{{ row.code }}</strong>
              <span class="caption t-3">{{ row.register_name }}<template v-if="row.branch_name"> · {{ row.branch_name }}</template></span>
            </span>
          </template>
          <template #cell-user_name="{ row }"><span class="sm">{{ row.user_name || '—' }}</span></template>
          <template #cell-opened_at="{ row }">
            <span class="stack" style="gap:0">
              <span class="sm">{{ fmtDate(row.opened_at, true) }}</span>
              <span class="caption" :class="row.closed_at ? 't-3' : 't-ok'">{{ row.closed_at ? fmtDate(row.closed_at, true) : $t('لسه مفتوحة') }}</span>
            </span>
          </template>
          <template #cell-sales_total="{ row }">
            <span class="stack" style="gap:0">
              <span class="num">{{ fmtMoney(salesTotal(row), currency) }}</span>
              <span class="caption t-3">{{ $t('{0} فاتورة', [salesCount(row)]) }}</span>
            </span>
          </template>
          <template #cell-expected_cash="{ row }">
            <span v-if="expectedOf(row) === null" class="t-3">—</span>
            <span v-else class="num">{{ fmtMoney(expectedOf(row), currency) }}</span>
          </template>
          <template #cell-variance="{ row }">
            <span v-if="row.status === 'open'" class="t-3">—</span>
            <span v-else-if="isExact(row.variance)" class="caption t-3">{{ $t('مظبوط') }}</span>
            <span v-else class="num pm" :class="Number(row.variance) < 0 ? 't-bad' : 't-ok'">{{ fmtSigned(row.variance) }}<span class="caption t-3 unit">{{ currencyLabel(currency) }}</span></span>
          </template>
          <template #cell-status="{ row }"><UiBadge :tone="row.status === 'open' ? 'primary' : 'neutral'">{{ SHIFT_STATUS[row.status] || row.status }}</UiBadge></template>
          <template #empty><UiEmpty icon="cash" :title="$t('مفيش ورديات')" :text="$t('افتح وردية من شاشة الكاشير.')" /></template>
        </UiTable>
      </div>
      <div class="panel-foot">
        <span class="caption t-3">{{ $t('{0} وردية', [total]) }}</span>
        <UiPagination :offset="offset" :limit="limit" :count="items.length" :total="total" @change="(o: number) => { offset = o; reload(); }" />
      </div>
    </section>

    <UiDrawer :open="!!openId" :title="sh ? sh.code : $t('الوردية')" :subtitle="sh ? whereLabel : ''" width="680px" @close="closeDrawer">
      <UiSkeleton v-if="dLoading" :lines="10" />
      <div v-else-if="sh" class="stack lg">
        <div class="row">
          <UiBadge :tone="isOpen ? 'primary' : 'neutral'">{{ SHIFT_STATUS[sh.status] || sh.status }}</UiBadge>
          <span class="caption t-3">{{ sh.user_name || '—' }} · {{ fmtDate(sh.opened_at, true) }}</span>
        </div>

        <div class="grid auto-4">
          <UiStat :label="$t('الرصيد الافتتاحي')" :value="fmtMoney(openingFloat, currency)" />
          <UiStat v-if="cashNet !== null" :label="$t('مبيعات كاش')" :value="fmtMoney(cashNet, currency)" />
          <UiStat :label="$t('إجمالي المبيعات')" :value="fmtMoney(salesTotalD, currency)" :hint="$t('{0} فاتورة', [salesCountD])" />
          <UiStat :label="$t('المتوقع في الدرج')" :value="expectedD === null ? '—' : fmtMoney(expectedD, currency)" :hint="isOpen ? $t('الافتتاحي + الكاش − الباقي − المرتجع + الدخول − الخروج') : undefined" />
        </div>

        <section v-if="!isOpen" class="panel">
          <div class="panel-head"><h2>{{ $t('التقفيل') }}</h2><span class="caption t-3">{{ fmtDate(sh.closed_at, true) }}</span></div>
          <div class="panel-body">
            <dl class="kv">
              <dt>{{ $t('المعدود') }}</dt><dd class="num">{{ fmtMoney(sh.counted_cash, currency) }}</dd>
              <dt>{{ $t('المتوقع') }}</dt><dd class="num">{{ fmtMoney(sh.expected_cash, currency) }}</dd>
              <dt>{{ $t('الفرق') }}</dt>
              <dd>
                <span v-if="isExact(sh.variance)" class="t-3">{{ $t('مظبوط') }}</span>
                <span v-else class="num pm" :class="Number(sh.variance) < 0 ? 't-bad' : 't-ok'">{{ fmtSigned(sh.variance) }}<span class="caption t-3 unit">{{ currencyLabel(currency) }}</span></span>
              </dd>
              <dt>{{ $t('قفلها') }}</dt><dd>{{ sh.closed_by_name || '—' }}</dd>
              <template v-if="sh.note"><dt>{{ $t('ملاحظة') }}</dt><dd>{{ sh.note }}</dd></template>
            </dl>
          </div>
        </section>

        <section v-if="tot && tot.by_method.length" class="panel">
          <div class="panel-head"><h2>{{ $t('تفصيل الدفع') }}</h2></div>
          <div class="panel-body flush">
            <div v-for="m in tot.by_method" :key="m.method" class="p-row">
              <span class="grow">
                <strong class="sm">{{ PAY[m.method] || m.method }}</strong><br>
                <span class="caption t-3">{{ $t('مبيعات {0}', [fmtMoney(m.sales, currency)]) }}<template v-if="Number(m.refunds) > 0"> · {{ $t('مرتجع {0}', [fmtMoney(m.refunds, currency)]) }}</template></span>
              </span>
              <span class="num">{{ fmtMoney(m.net, currency) }}</span>
            </div>
          </div>
        </section>

        <section class="panel">
          <div class="panel-head">
            <h2>{{ $t('حركة الخزنة') }}</h2>
            <span v-if="tot" class="caption t-3">{{ $t('دخول {0} · خروج {1}', [fmtMoney(tot.cash_in, currency), fmtMoney(tot.cash_out, currency)]) }}</span>
          </div>
          <div class="panel-body flush">
            <p v-if="!d.movements.length" class="p-row caption t-3">{{ $t('مفيش حركة على الخزنة في الوردية دي.') }}</p>
            <div v-for="m in d.movements" :key="m.id" class="p-row">
              <span class="grow">
                <strong class="sm">{{ MOVE_KINDS[m.kind] || m.kind }}</strong><br>
                <span class="caption t-3">{{ m.reason }} · {{ m.actor_label }} · {{ fmtRel(m.at) }}</span>
              </span>
              <span class="num pm" :class="m.kind === 'in' ? 't-ok' : 't-bad'">{{ (m.kind === 'in' ? '+' : '−') + fmtMoney(m.amount, currency) }}</span>
            </div>
          </div>
          <div v-if="isOpen && can('cash.move')" class="panel-body stack sf-form">
            <div class="form-grid">
              <UiField :label="$t('النوع')" v-slot="x"><UiSelect :id="x.id" v-model="mv.kind" :options="moveOptions" /></UiField>
              <UiField :label="$t('المبلغ')" v-slot="x"><UiInput :id="x.id" v-model.number="mv.amount" type="number" min="0" inputmode="decimal" /></UiField>
              <UiField :label="$t('السبب')" v-slot="x"><UiInput :id="x.id" v-model="mv.reason" :placeholder="$t('مثال: شراء أكياس')" /></UiField>
            </div>
            <UiButton class="self-start" icon="plus" :loading="busy" :disabled="!moveValid" @click="addMove">{{ $t('تسجيل الحركة') }}</UiButton>
          </div>
        </section>
      </div>

      <UiModal :open="closeOpen" :title="$t('تقفيل الوردية')" size="sm" @close="closeOpen = false">
        <div class="stack">
          <p class="sm t-2">{{ $t('اعدّ اللي في الدرج واكتبه زي ما هو. النظام هو اللي بيحسب الفرق.') }}</p>
          <UiField :label="$t('الكاش المعدود')" :id="COUNTED_ID" required v-slot="x"><UiInput :id="x.id" v-model.number="closeForm.counted_cash" type="number" min="0" inputmode="decimal" /></UiField>
          <UiField :label="$t('ملاحظة')" v-slot="x"><UiInput :id="x.id" v-model="closeForm.note" :placeholder="$t('سبب الفرق مثلًا')" /></UiField>
        </div>
        <template #footer>
          <UiButton variant="primary" :loading="busy" :disabled="!countedValid" @click="submitClose">{{ $t('اقفل الوردية') }}</UiButton>
          <UiButton variant="ghost" @click="closeOpen = false">{{ $t('إلغاء') }}</UiButton>
        </template>
      </UiModal>

      <template v-if="sh && isOpen && can('cash.shift')" #footer>
        <UiButton variant="primary" icon="cash" @click="openCloseModal">{{ $t('تقفيل الوردية') }}</UiButton>
      </template>
    </UiDrawer>
  </div>
</template>
<script setup lang="ts">
import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiButton, UiInput, UiSelect, UiField, UiTable, UiTabs, UiBadge, UiStat, UiDrawer, UiModal, UiPagination, UiEmpty, UiSkeleton, fmtMoney, fmtDate, fmtRel, fmtSigned, currencyLabel, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { can, me } from '../session';
import { useQueryState } from '../../shell/useQuery';
import { CASH_MOVES as MOVE_KINDS, PAY_METHODS as PAY } from '../labels';
import { t } from '../../i18n';

/** A shift is feminine in Arabic, so it keeps its own two words instead of the document statuses. */
const SHIFT_STATUS: Record<string, string> = { open: t('مفتوحة'), closed: t('مقفولة') };
const COUNTED_ID = 'sf-counted';

const f = useQueryState({ status: 'open' });
const items = ref<any[]>([]); const total = ref(0); const loading = ref(true);
const limit = 50; const offset = ref(0);
const openId = ref<string | null>(null);
const d = ref<any>(null); const dLoading = ref(false); const busy = ref(false);
const closeOpen = ref(false);
const closeForm = reactive<{ counted_cash: any; note: string }>({ counted_cash: '', note: '' });
const mv = reactive<{ kind: string; amount: any; reason: string }>({ kind: 'in', amount: '', reason: '' });

const currency = computed(() => me.value?.tenant.currency || 'EGP');
const statusTabs = computed(() => [{ key: 'open', label: t('المفتوحة') }, { key: 'closed', label: t('المقفولة') }, { key: 'all', label: t('الكل') }]);
const columns = computed(() => [
  { key: 'code', label: t('الوردية') },
  { key: 'user_name', label: t('الكاشير'), width: '140px' },
  { key: 'opened_at', label: t('من/إلى'), width: '190px' },
  { key: 'sales_total', label: t('المبيعات'), num: true, align: 'end' as const, width: '140px' },
  { key: 'expected_cash', label: t('المتوقع في الدرج'), num: true, align: 'end' as const, width: '150px' },
  { key: 'variance', label: t('الفرق'), num: true, align: 'end' as const, width: '120px' },
  { key: 'status', label: t('الحالة'), width: '110px' },
]);
const moveOptions = computed(() => Object.entries(MOVE_KINDS).map(([value, label]) => ({ value, label })));

/* an open drawer's numbers live in `live`/`totals`; a closed one already carries its counted figures */
const salesTotal = (r: any) => Number(r.live ? r.live.sales_total : r.sales_total || 0);
const salesCount = (r: any) => Number(r.live ? r.live.sales_count : r.sales_count || 0);
const expectedOf = (r: any) => { const v = r.status === 'open' ? r.live?.expected_cash : r.expected_cash; return v === null || v === undefined ? null : Number(v); };
const isExact = (v: any) => Math.abs(Number(v || 0)) < 0.005;

const sh = computed(() => d.value?.shift || null);
const tot = computed(() => d.value?.totals || null);
const isOpen = computed(() => sh.value?.status === 'open');
const whereLabel = computed(() => [sh.value?.register_name, sh.value?.branch_name].filter(Boolean).join(' · '));
const openingFloat = computed(() => Number((tot.value ? tot.value.opening_float : sh.value?.opening_float) || 0));
const cashNet = computed(() => { const m = tot.value?.by_method?.find((x: any) => x.method === 'cash'); return m ? Number(m.net) : null; });
const salesTotalD = computed(() => Number((tot.value ? tot.value.sales_total : sh.value?.sales_total) || 0));
const salesCountD = computed(() => Number((tot.value ? tot.value.sales_count : sh.value?.sales_count) || 0));
const expectedD = computed(() => { const v = tot.value ? tot.value.expected_cash : sh.value?.expected_cash; return v === null || v === undefined ? null : Number(v); });
const countedValid = computed(() => String(closeForm.counted_cash ?? '').trim() !== '' && Number(closeForm.counted_cash) >= 0);
const moveValid = computed(() => Number(mv.amount) > 0 && mv.reason.trim().length >= 2);

async function reload() {
  loading.value = true;
  try { const r = await api.get('/api/v1/shifts' + qs({ status: f.value.status, limit, offset: offset.value })); items.value = r.items; total.value = r.total; }
  catch (e) { toast.error(errText(e)); } finally { loading.value = false; }
}
async function loadDetail() {
  if (!openId.value) { d.value = null; return; }
  dLoading.value = true;
  try { d.value = await api.get(`/api/v1/pos/shifts/${openId.value}`); }
  catch (e) { toast.error(errText(e)); openId.value = null; } finally { dLoading.value = false; }
}
function closeDrawer() { openId.value = null; closeOpen.value = false; }
function openCloseModal() {
  closeForm.counted_cash = ''; closeForm.note = '';
  closeOpen.value = true;
  // the modal's focus trap lands on its close button; put the cursor in the count box instead
  nextTick(() => nextTick(() => document.getElementById(COUNTED_ID)?.focus()));
}
async function submitClose() {
  busy.value = true;
  try {
    const r = await api.post(`/api/v1/pos/shifts/${openId.value}/close`, { counted_cash: Number(closeForm.counted_cash), note: closeForm.note.trim() || null });
    closeOpen.value = false;
    if (isExact(r.variance)) toast.success(t('الخزنة مظبوطة'));
    else toast.info(t('الفرق: {0}', [`${fmtSigned(r.variance)} ${currencyLabel(currency.value)}`]));
    await Promise.all([loadDetail(), reload()]);
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
async function addMove() {
  busy.value = true;
  try {
    await api.post(`/api/v1/pos/shifts/${openId.value}/movements`, { kind: mv.kind, amount: Number(mv.amount), reason: mv.reason.trim() });
    toast.success(t('اتسجلت الحركة'));
    mv.amount = ''; mv.reason = '';
    await Promise.all([loadDetail(), reload()]);
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
watch(openId, loadDetail);
watch(() => f.value.status, () => { offset.value = 0; reload(); });
onMounted(reload);
</script>
<style>
.sf-form{border-top:1px solid var(--line);background:var(--tile-2)}
</style>
