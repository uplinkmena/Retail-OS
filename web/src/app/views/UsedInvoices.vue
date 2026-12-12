<template>
  <div class="stack lg">
    <PageHeader :title="$t('فواتير المستعمل')" :description="$t('فواتير الشراء والبيع بترقيم المستعمل. ابحث برقم الفاتورة أو الاسم أو الموبايل أو الـ IMEI.')">
      <template #actions>
        <UiButton v-if="f.kind === 'purchases' && can('used.buy')" variant="primary" icon="plus" to="/used/buy">{{ $t('شراء جهاز') }}</UiButton>
        <UiButton v-else-if="can('used.sell')" variant="primary" icon="cart" to="/used/sell">{{ $t('بيع جهاز') }}</UiButton>
      </template>
    </PageHeader>
    <section class="panel">
      <UiTabs v-model="f.kind" :tabs="tabs" />
      <div class="panel-body row wrap">
        <UiInput v-model="f.q" icon="search" :placeholder="$t('رقم الفاتورة، الاسم، الموبايل أو الـ IMEI')" style="max-width:340px" @enter="apply" />
        <UiSelect v-model="f.status" :options="[{ value: '', label: $t('كل الفواتير') }, { value: 'done', label: $t('سارية') }, { value: 'cancelled', label: $t('ملغية') }]" style="max-width:160px" :aria-label="$t('الحالة')" />
        <UiButton icon="search" @click="apply">{{ $t('بحث') }}</UiButton>
      </div>
      <div class="panel-body flush">
        <UiTable :columns="columns" :rows="items" :loading="loading" row-key="id" clickable @row-click="(r: any) => router.push(`/used/print/${f.kind === 'purchases' ? 'purchase' : 'sale'}/${r.id}`)">
          <template #cell-code="{ row }"><span class="stack" style="gap:0"><strong class="mono ltr sm" style="text-align:start">{{ row.code }}</strong><span class="caption t-3">{{ fmtDate(row.created_at, true) }}</span></span></template>
          <template #cell-who="{ row }"><span class="stack" style="gap:0"><span class="sm">{{ (f.kind === 'purchases' ? row.seller_name : row.customer_name) || $t('مشتري نقدي') }}</span><span class="caption t-3 mono ltr" style="text-align:start">{{ (f.kind === 'purchases' ? row.seller_phone : row.customer_phone) || '' }}</span></span></template>
          <template #cell-devices="{ row }"><span class="num sm">{{ row.devices }}</span></template>
          <template #cell-total="{ row }"><span class="num sm">{{ fmtDec(row.total) }}</span></template>
          <template #cell-rest="{ row }"><span class="num sm" :class="row.rest > 0 ? 'ug-out' : 't-3'">{{ row.rest > 0 ? fmtDec(row.rest) : '—' }}</span></template>
          <template #cell-status="{ row }"><UiBadge :tone="row.status === 'done' ? 'success' : 'danger'" dot>{{ row.status === 'done' ? $t('سارية') : $t('ملغية') }}</UiBadge></template>
          <template #empty><UiEmpty icon="receipt" :title="$t('مفيش فواتير')" /></template>
        </UiTable>
      </div>
      <div class="panel-foot">
        <span class="caption t-3">{{ $t('{0} فاتورة', [total]) }}</span>
        <UiPagination :offset="offset" :limit="limit" :count="items.length" :total="total" @change="(o: number) => { offset = o; reload(); }" />
      </div>
    </section>
  </div>
</template>
<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiBadge, UiButton, UiEmpty, UiInput, UiPagination, UiSelect, UiTable, UiTabs, fmtDate, fmtDec, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { can } from '../session';
import { useQueryState } from '../../shell/useQuery';
import { t } from '../../i18n';
import '../used.css';

/** The used-goods invoices, sales and purchases, each opening on its A4 page. */
const router = useRouter();
const f = useQueryState({ kind: 'sales', q: '', status: '' });
const items = ref<any[]>([]); const total = ref(0); const loading = ref(true);
const limit = 50; const offset = ref(0);
const tabs = [{ key: 'sales', label: t('البيع') }, { key: 'purchases', label: t('الشراء') }];
const columns = computed(() => [
  { key: 'code', label: t('الفاتورة'), width: '170px' },
  { key: 'who', label: f.value.kind === 'purchases' ? t('البائع') : t('المشتري') },
  { key: 'devices', label: t('أجهزة'), num: true, align: 'end' as const, width: '80px' },
  { key: 'total', label: t('الإجمالي'), num: true, align: 'end' as const, width: '120px' },
  { key: 'rest', label: f.value.kind === 'purchases' ? t('الباقي للبائع') : t('الباقي عليه'), num: true, align: 'end' as const, width: '120px' },
  { key: 'status', label: t('الحالة'), width: '110px' },
]);
async function reload() {
  loading.value = true;
  try { const r = await api.get(`/api/v1/used/${f.value.kind === 'purchases' ? 'purchases' : 'sales'}` + qs({ q: f.value.q || undefined, status: f.value.status || undefined, limit, offset: offset.value })); items.value = r.items; total.value = r.total; }
  catch (e) { toast.error(errText(e)); } finally { loading.value = false; }
}
function apply() { offset.value = 0; reload(); }
watch(() => [f.value.kind, f.value.status], apply);
reload();
</script>
