<template>
  <div class="stack lg">
    <PageHeader :title="$t('السيريال و IMEI')" :description="$t('كل قطعة برقمها: داخلة منين، في أنهي مخزن، واتحركت إمتى. ابحث بالرقم كامل أو بآخر أرقام منه.')" />

    <section class="panel">
      <div class="panel-head wrap">
        <div class="hstack grow">
          <UiInput v-model="f.q" icon="search" class="grow" :placeholder="$t('امسح أو اكتب الرقم التسلسلي / IMEI')" @enter="reload" />
          <UiSelect v-if="warehouses.length > 1" v-model="f.warehouse_id" :options="whOptions" style="max-width:220px" />
        </div>
        <UiButton v-if="f.status === 'in_stock' && items.length" icon="barcode" @click="printLabels(items)">{{ $t('اطبع ملصقات الـ {0} قطعة', [items.length]) }}</UiButton>
      </div>
      <UiTabs v-model="f.status" :tabs="statusTabs" />
      <div class="panel-body flush">
        <UiTable :columns="columns" :rows="items" :loading="loading" row-key="id" clickable @row-click="openOne">
          <template #cell-serial="{ row }"><strong class="mono ltr" style="text-align:start">{{ row.serial }}</strong></template>
          <template #cell-name="{ row }">
            <span class="stack" style="gap:0"><span class="sm">{{ row.name }}<span v-if="row.variant_name" class="t-2"> — {{ row.variant_name }}</span></span><span class="caption t-3 mono ltr" style="text-align:start">{{ row.sku || '—' }}</span></span>
          </template>
          <template #cell-status="{ row }"><UiBadge :tone="row.status === 'in_stock' ? 'success' : row.status === 'sold' ? 'primary' : 'neutral'">{{ SERIAL_STATUS[row.status] || row.status }}</UiBadge></template>
          <template #cell-warehouse_name="{ row }">{{ row.warehouse_name || '—' }}</template>
          <template #cell-received_at="{ row }"><span class="sm">{{ fmtDate(row.received_at) }}</span></template>
          <template #empty><UiEmpty icon="hash" :title="$t('مفيش أرقام')" :text="$t('الأرقام بتتسجل وقت استلام الأصناف اللي متابَعة بالسيريال أو IMEI.')" /></template>
        </UiTable>
      </div>
      <div class="panel-foot">
        <span class="caption t-3">{{ $t('{0} قطعة', [total]) }}</span>
        <UiPagination :offset="offset" :limit="limit" :count="items.length" :total="total" @change="(o: number) => { offset = o; reload(); }" />
      </div>
    </section>

    <UiDrawer :open="!!detail" :title="detail?.serial.serial || ''" :subtitle="detail?.serial.name || ''" width="620px" @close="detail = null">
      <div v-if="detail" class="stack lg">
        <dl class="kv">
          <dt>{{ $t('الصنف') }}</dt><dd>{{ detail.serial.name }}<span v-if="detail.serial.variant_name"> — {{ detail.serial.variant_name }}</span></dd>
          <dt>{{ $t('الحالة') }}</dt><dd>{{ SERIAL_STATUS[detail.serial.status] || detail.serial.status }} <UiButton v-if="detail.serial.status === 'in_stock'" size="sm" icon="barcode" @click="printLabels([detail.serial])">{{ $t('اطبع ملصقه') }}</UiButton></dd>
          <dt>{{ $t('المخزن') }}</dt><dd>{{ detail.serial.warehouse_name || '—' }}</dd>
          <template v-if="detail.serial.batch_no"><dt>{{ $t('التشغيلة') }}</dt><dd class="mono ltr">{{ detail.serial.batch_no }}</dd></template>
          <template v-if="detail.serial.expires_on"><dt>{{ $t('تاريخ الانتهاء') }}</dt><dd>{{ fmtDate(detail.serial.expires_on) }}</dd></template>
          <dt>{{ $t('دخل المخزن') }}</dt><dd>{{ fmtDate(detail.serial.received_at, true) }}</dd>
          <template v-if="detail.serial.sold_at"><dt>{{ $t('اتباع') }}</dt><dd>{{ fmtDate(detail.serial.sold_at, true) }}</dd></template>
          <template v-if="detail.serial.note"><dt>{{ $t('ملاحظة') }}</dt><dd>{{ detail.serial.note }}</dd></template>
        </dl>
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('رحلة القطعة') }}</h2></div>
          <div class="panel-body flush">
            <div v-for="m in detail.moves" :key="m.id" class="p-row">
              <span class="grow"><strong class="sm">{{ REASONS[m.reason] || m.reason }}</strong><span v-if="m.doc_code" class="caption t-3 mono ltr"> {{ m.doc_code }}</span><br><span class="caption t-3">{{ m.warehouse_name }} · {{ fmtDate(m.at, true) }} · {{ m.actor_label }}</span></span>
              <span class="num pm" :class="Number(m.qty) > 0 ? 't-ok' : 't-bad'">{{ Number(m.qty) > 0 ? '+1' : '−1' }}</span>
            </div>
          </div>
        </section>
      </div>
    </UiDrawer>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiButton, UiInput, UiSelect, UiTable, UiTabs, UiBadge, UiDrawer, UiPagination, UiEmpty, fmtDate, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { useQueryState } from '../../shell/useQuery';
import { MOVE_REASONS as REASONS, SERIAL_STATUS } from '../labels';
import { t } from '../../i18n';

const f = useQueryState({ q: '', status: 'in_stock', warehouse_id: '' });
const meta = ref<any>(null); const items = ref<any[]>([]); const total = ref(0); const loading = ref(true);
const detail = ref<any>(null);
const limit = 50; const offset = ref(0);
const warehouses = computed(() => meta.value?.warehouses || []);
const whOptions = computed(() => [{ value: '', label: t('كل المخازن') }, ...warehouses.value.map((w: any) => ({ value: w.id, label: w.name }))]);
const statusTabs = computed(() => [
  { key: 'in_stock', label: t('في المخزن') }, { key: 'in_transit', label: t('في الطريق') },
  { key: 'sold', label: t('مباع') }, { key: 'scrapped', label: t('خارج الخدمة') }, { key: 'all', label: t('الكل') },
]);
const columns = computed(() => [
  { key: 'serial', label: t('الرقم'), width: '200px' },
  { key: 'name', label: t('الصنف') },
  { key: 'status', label: t('الحالة'), width: '130px' },
  { key: 'warehouse_name', label: t('المخزن'), width: '150px' },
  { key: 'received_at', label: t('دخل'), width: '120px' },
]);
async function reload() {
  loading.value = true;
  try { const r = await api.get('/api/v1/inventory/serials' + qs({ ...f.value, limit, offset: offset.value })); items.value = r.items; total.value = r.total; }
  catch (e) { toast.error(errText(e)); } finally { loading.value = false; }
}
/** IMEI / serial labels, one a piece, on the 50 × 25 mm serial sticker: the model and the number as a barcode the till can scan. */
function printLabels(pieces: any[]) {
  let dpi = 203; try { dpi = localStorage.getItem('ros.labels.dpi') === '300' ? 300 : 203; } catch { /* private mode */ }
  const job = { at: Date.now(), opts: { template: 'serial', price: false, store: false, dpi }, items: pieces.map((p) => ({ name: p.name, variant_name: p.variant_name || null, barcode: p.serial, qty: 1 })) };
  try { localStorage.setItem('ros.labels.print', JSON.stringify(job)); } catch { /* private mode */ }
  window.open('/labels/print', '_blank');
}
async function openOne(row: any) {
  try { detail.value = await api.get(`/api/v1/inventory/serials/${row.id}`); } catch (e) { toast.error(errText(e)); }
}
watch(() => [f.value.status, f.value.warehouse_id, f.value.q], () => { offset.value = 0; reload(); });
onMounted(async () => {
  try { meta.value = await api.get('/api/v1/inventory/meta'); } catch { /* the list still works without the warehouse filter */ }
  reload();
});
</script>
