<template>
  <div class="stack lg">
    <PageHeader :title="$t('طلبات الشراء')" :description="$t('الطلب بيروح للمورد على واتساب بلينك خاص بيه، وهو بيرد عليه صنف صنف — والاستلام بيدخل المخزن ويتحسب على حسابه.')">
      <template #actions>
        <UiButton v-if="canBuy" variant="primary" icon="plus" to="/purchases/new">{{ $t('طلب جديد') }}</UiButton>
        <UiButton to="/supplier-returns" variant="outline" icon="refresh">{{ $t('مرتجع للمورد') }}</UiButton>
        <UiButton to="/suppliers" variant="outline" icon="building">{{ $t('الموردون') }}</UiButton>
      </template>
    </PageHeader>

    <section class="panel">
      <UiTabs v-model="f.status" :tabs="tabs" />
      <div class="panel-body flush">
        <UiTable :columns="columns" :rows="items" :loading="loading" row-key="id" clickable @row-click="(r: any) => $router.push(`/purchases/${r.id}`)">
          <template #cell-code="{ row }">
            <span class="stack" style="gap:0">
              <strong class="mono ltr" style="text-align:start">{{ row.code }}</strong>
              <span class="caption t-3">{{ row.supplier_name }}</span>
            </span>
          </template>
          <template #cell-status="{ row }"><UiBadge :tone="PO_TONE[row.status] || 'neutral'" dot>{{ PO_STATUS[row.status] || row.status }}</UiBadge></template>
          <template #cell-total="{ row }">
            <span class="stack" style="gap:0;text-align:end">
              <span class="num">{{ fmtMoney(row.total, currency) }}</span>
              <span v-if="row.status !== 'draft' && Number(row.confirmed_total) !== Number(row.total)" class="caption t-3">{{ $t('وافق على {0}', [fmtMoney(row.confirmed_total, currency)]) }}</span>
            </span>
          </template>
          <template #cell-received_total="{ row }">
            <span class="num" :class="Number(row.received_total) > 0 ? 't-ok' : 't-3'">{{ fmtMoney(row.received_total, currency) }}</span>
          </template>
          <template #cell-expected_on="{ row }"><span class="sm">{{ row.expected_on ? fmtDate(row.expected_on) : '—' }}</span></template>
          <template #cell-created_at="{ row }"><span class="sm">{{ fmtRel(row.created_at) }}</span></template>
          <template #empty><UiEmpty icon="truck" :title="$t('مفيش طلبات شراء')" :text="$t('اعمل طلب، والنظام هيقترح عليك الناقص من الرفوف.')" /></template>
        </UiTable>
      </div>
      <div class="panel-foot">
        <span class="caption t-3">{{ $t('{0} طلب', [total]) }}</span>
        <UiPagination :offset="offset" :limit="limit" :count="items.length" :total="total" @change="(o: number) => { offset = o; reload(); }" />
      </div>
    </section>
  </div>
</template>
<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiBadge, UiButton, UiEmpty, UiPagination, UiTable, UiTabs, fmtDate, fmtMoney, fmtRel, toast } from '../../ui';
import { api, errText, qs as query } from '../../api';
import { can, me } from '../session';
import { useQueryState } from '../../shell/useQuery';
import { t } from '../../i18n';
import { PO_STATUS, PO_TONE } from '../purchases';

const f = useQueryState({ status: 'open' });
const items = ref<any[]>([]); const total = ref(0); const loading = ref(true);
const limit = 50; const offset = ref(0);

const currency = computed(() => me.value?.tenant.currency || 'EGP');
const canBuy = computed(() => can('purchase.request'));
const tabs = computed(() => [
  { key: 'open', label: t('اللي شغّال') },
  { key: 'draft', label: PO_STATUS.draft },
  { key: 'sent', label: PO_STATUS.sent },
  { key: 'received', label: PO_STATUS.received },
  { key: '', label: t('الكل') },
]);
const columns = computed(() => [
  { key: 'code', label: t('الطلب') },
  { key: 'status', label: t('الحالة'), width: '140px' },
  { key: 'total', label: t('الإجمالي'), num: true, align: 'end' as const, width: '170px' },
  { key: 'received_total', label: t('اللي وصل'), num: true, align: 'end' as const, width: '130px' },
  { key: 'expected_on', label: t('المتوقع'), width: '120px' },
  { key: 'created_at', label: t('اتعمل'), width: '110px' },
]);

async function reload() {
  loading.value = true;
  try {
    const p: any = { limit, offset: offset.value };
    if (f.value.status === 'open') p.open = true; else if (f.value.status) p.status = f.value.status;
    const r = await api.get('/api/v1/purchase-orders' + query(p));
    items.value = r.items; total.value = r.total;
  } catch (e) { toast.error(errText(e)); } finally { loading.value = false; }
}
watch(() => f.value.status, () => { offset.value = 0; reload(); });
reload();
</script>
