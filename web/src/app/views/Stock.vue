<template>
  <div class="stack lg">
    <PageHeader :title="$t('المخزون')" :description="$t('رصيد كل صنف في كل مخزن، واللي وراه في دفتر الحركة. أي رقم هنا ليه سبب مكتوب.')">
      <template #actions>
        <UiButton v-if="meta?.can.adjust" variant="primary" icon="plus" @click="$router.push({ path: '/stock/adjustments/new', query: { warehouse_id: f.warehouse_id || undefined, kind: 'receive' } })">{{ $t('استلام بضاعة') }}</UiButton>
        <UiButton icon="activity" @click="$router.push('/stock/moves')">{{ $t('دفتر الحركة') }}</UiButton>
      </template>
    </PageHeader>

    <div v-if="alerts" class="grid auto-4">
      <button type="button" class="pick stat-pick" :class="{ on: f.state === 'low' }" @click="setState('low')"><span class="caption t-3">{{ $t('قرب يخلص') }}</span><strong class="num big">{{ alerts.counts.low }}</strong></button>
      <button type="button" class="pick stat-pick" :class="{ on: f.state === 'out' }" @click="setState('out')"><span class="caption t-3">{{ $t('خلص') }}</span><strong class="num big">{{ alerts.counts.out }}</strong></button>
      <button v-if="hasModule('batches_expiry')" type="button" class="pick stat-pick" @click="$router.push('/stock/expiry')"><span class="caption t-3">{{ $t('قرب ينتهي') }}</span><strong class="num big">{{ alerts.counts.near_expiry + alerts.counts.expired }}</strong></button>
      <button type="button" class="pick stat-pick" :class="{ on: f.state === 'dead' }" @click="setState('dead')"><span class="caption t-3">{{ $t('راكد') }}</span><strong class="num big">{{ alerts.counts.dead }}</strong></button>
    </div>
    <UiAlert v-if="alerts?.counts.negative" tone="warning" :title="$t('فيه {0} صنف رصيدهم بالسالب', [alerts.counts.negative])">
      <div class="stack sm-gap">{{ $t('يعني اتباع أو اتصرف أكتر من اللي اتسجل دخوله. اعمل جرد أو تسوية.') }}
        <UiButton size="sm" class="self-start" @click="setState('negative')">{{ $t('عرضهم') }}</UiButton></div>
    </UiAlert>

    <section class="panel">
      <div class="panel-head wrap">
        <div class="hstack grow">
          <UiSelect v-if="warehouses.length > 1" v-model="f.warehouse_id" :options="whOptions" style="max-width:240px" />
          <UiInput v-model="f.q" icon="search" class="grow" :placeholder="$t('ابحث بالاسم أو الكود أو امسح الباركود')" @enter="reload" />
        </div>
        <UiButton v-if="can('report.export') && can('product.cost')" size="sm" icon="download" @click="exportMoves">{{ $t('تصدير الحركة') }}</UiButton>
      </div>
      <UiTabs v-model="f.state" :tabs="stateTabs" />
      <div class="panel-body flush">
        <UiTable :columns="columns" :rows="items" :loading="loading" row-key="variant_id" clickable @row-click="open">
          <template #cell-name="{ row }">
            <span class="hstack">
              <ProductThumb :src="row.thumb" :name="row.name" size="sm" />
              <span class="stack" style="gap:0">
                <strong>{{ row.name }}<span v-if="row.variant_name" class="t-2"> — {{ row.variant_name }}</span></strong>
                <span class="caption t-3 mono ltr" style="text-align:start">{{ row.variant_sku || row.sku || '—' }}</span>
              </span>
            </span>
          </template>
          <template #cell-on_hand="{ row }">
            <span class="num" :class="qtyTone(row)">{{ fmtNum(row.on_hand, 3) }}</span>
            <span class="caption t-3 unit">{{ row.unit_symbol }}</span>
          </template>
          <template #cell-available="{ row }">
            <span class="num">{{ fmtNum(row.available, 3) }}</span>
            <span v-if="Number(row.reserved) > 0" class="caption t-3"> ({{ $t('محجوز {0}', [fmtNum(row.reserved, 3)]) }})</span>
            <span v-if="Number(row.incoming) > 0" class="caption t-3"> · {{ $t('جاي {0}', [fmtNum(row.incoming, 3)]) }}</span>
          </template>
          <template #cell-reorder_point="{ row }">
            <span v-if="row.reorder_point === null" class="t-3">—</span>
            <span v-else class="num">{{ fmtNum(row.reorder_point, 3) }}</span>
          </template>
          <template #cell-value="{ row }">{{ fmtMoney(row.value, currency) }}</template>
          <template #empty><UiEmpty icon="box" :title="$t('مفيش أصناف هنا')" :text="$t('غيّر الفلتر أو المخزن، أو استلم بضاعة الأول.')" /></template>
        </UiTable>
      </div>
      <div class="panel-foot">
        <span class="caption t-3">{{ $t('إجمالي الكمية {0}', [fmtNum(totals.qty, 3)]) }}<template v-if="showCost"> · {{ $t('قيمة المخزون {0}', [fmtMoney(totals.value, currency)]) }}</template></span>
        <UiPagination :offset="offset" :limit="limit" :count="items.length" :total="total" @change="(o: number) => { offset = o; reload(); }" />
      </div>
    </section>

    <StockDetail :variant-id="openId" :meta="meta" @close="openId = null" @changed="reload" />
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import ProductThumb from '../components/ProductThumb.vue';
import StockDetail from '../components/StockDetail.vue';
import { UiButton, UiInput, UiSelect, UiTable, UiTabs, UiPagination, UiEmpty, UiAlert, fmtNum, fmtMoney, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { can, hasModule, me } from '../session';
import { useQueryState } from '../../shell/useQuery';
import { t } from '../../i18n';

const f = useQueryState({ warehouse_id: '', q: '', state: 'all', sort: 'name' });
const meta = ref<any>(null); const alerts = ref<any>(null);
const items = ref<any[]>([]); const total = ref(0); const totals = ref<any>({ qty: 0, value: 0 });
const limit = 50; const offset = ref(0); const loading = ref(true);
const openId = ref<string | null>(null);
const currency = computed(() => meta.value?.currency || me.value?.tenant.currency || 'EGP');
const showCost = computed(() => !!meta.value?.can.cost);
const warehouses = computed(() => meta.value?.warehouses || []);
const whOptions = computed(() => [{ value: '', label: t('كل المخازن') }, ...warehouses.value.map((w: any) => ({ value: w.id, label: w.branch_name ? `${w.name} — ${w.branch_name}` : w.name }))]);
const stateTabs = computed(() => [
  { key: 'all', label: t('الكل') }, { key: 'in', label: t('موجود') },
  { key: 'low', label: t('قرب يخلص'), count: alerts.value?.counts.low },
  { key: 'out', label: t('خلص'), count: alerts.value?.counts.out },
  { key: 'dead', label: t('راكد'), count: alerts.value?.counts.dead },
  { key: 'reserved', label: t('محجوز') },
]);
const columns = computed(() => [
  { key: 'name', label: t('الصنف') },
  { key: 'on_hand', label: t('الرصيد'), num: true, align: 'end' as const },
  { key: 'available', label: t('المتاح'), num: true, align: 'end' as const },
  { key: 'reorder_point', label: t('حد الطلب'), num: true, align: 'end' as const },
  ...(showCost.value ? [{ key: 'value', label: t('القيمة'), num: true, align: 'end' as const }] : []),
]);
const qtyTone = (r: any) => (Number(r.on_hand) < 0 ? 'bad' : Number(r.on_hand) <= 0 ? 't-3' : r.reorder_point !== null && Number(r.on_hand) <= Number(r.reorder_point) ? 'warn' : '');

function setState(s: string) { f.value.state = f.value.state === s ? 'all' : s; }
function open(row: any) { openId.value = row.variant_id; }
async function reload() {
  loading.value = true;
  try {
    const r = await api.get('/api/v1/inventory/stock' + qs({ ...f.value, limit, offset: offset.value }));
    items.value = r.items; total.value = r.total; totals.value = r.totals || { qty: 0, value: 0 };
  } catch (e) { toast.error(errText(e)); } finally { loading.value = false; }
}
async function loadAlerts() { try { alerts.value = await api.get('/api/v1/inventory/alerts' + qs({ warehouse_id: f.value.warehouse_id })); } catch { /* alerts are a bonus, never block the page */ } }
function exportMoves() { window.location.href = '/api/v1/inventory/moves.csv' + qs({ warehouse_id: f.value.warehouse_id }); }

watch(() => [f.value.state, f.value.warehouse_id, f.value.sort], () => { offset.value = 0; reload(); loadAlerts(); });
watch(() => f.value.q, () => { offset.value = 0; reload(); });
onMounted(async () => {
  try { meta.value = await api.get('/api/v1/inventory/meta'); } catch (e) { toast.error(errText(e)); }
  await Promise.all([reload(), loadAlerts()]);
});
</script>
<style>
.stat-pick{align-items:flex-start;gap:4px}
.stat-pick .big{font-size:26px;font-family:var(--display);line-height:1}
.panel-head.wrap{flex-wrap:wrap;gap:10px}
.panel-head.wrap > .ui-btn{flex:none}
.panel-foot{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:10px 16px;border-top:1px solid var(--line)}
.num.bad{color:var(--bad);font-weight:600}
.num.warn{color:var(--warn);font-weight:600}
</style>
