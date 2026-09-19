<template>
  <div class="stack lg">
    <PageHeader :title="$t('التحويلات بين المخازن')" :description="$t('البضاعة تخرج من مخزن، تفضل «في الطريق»، وتدخل التاني لما حد يستلمها فعلًا.')">
      <template #actions>
        <UiButton v-if="meta?.can.transfer" variant="primary" icon="plus" @click="$router.push('/stock/transfers/new')">{{ $t('تحويل جديد') }}</UiButton>
      </template>
    </PageHeader>

    <UiAlert v-if="inTransit" tone="warning" :title="$t('{0} تحويل في الطريق', [inTransit])">
      <div class="stack sm-gap">{{ $t('البضاعة دي خرجت من مخزنها ولسه محدش استلمها. افتح التحويل واستلمه لما يوصل.') }}
        <UiButton size="sm" class="self-start" @click="f.status = 'sent'">{{ $t('عرضهم') }}</UiButton></div>
    </UiAlert>

    <section class="panel">
      <div class="panel-head wrap">
        <div class="hstack grow">
          <UiSelect v-if="warehouses.length > 1" v-model="f.warehouse_id" :options="whOptions" style="max-width:220px" />
          <UiInput v-model="f.q" icon="search" class="grow" :placeholder="$t('رقم التحويل')" @enter="reload" />
        </div>
      </div>
      <UiTabs v-model="f.status" :tabs="statusTabs" />
      <div class="panel-body flush">
        <UiTable :columns="columns" :rows="items" :loading="loading" row-key="id" clickable @row-click="(r: any) => $router.push(`/stock/transfers/${r.id}`)">
          <template #cell-code="{ row }">
            <span class="stack" style="gap:0"><strong class="mono ltr" style="text-align:start">{{ row.code }}</strong><span class="caption t-3">{{ fmtRel(row.created_at) }}</span></span>
          </template>
          <template #cell-route="{ row }"><span class="hstack sm">{{ row.from_name }}<UiIcon name="arrow-left" :size="14" />{{ row.to_name }}</span></template>
          <template #cell-status="{ row }"><UiBadge :tone="DOC_TONE[row.status]">{{ DOC_STATUS[row.status] || row.status }}</UiBadge></template>
          <template #cell-qty="{ row }">
            <span class="num">{{ fmtNum(row.status === 'received' ? row.total_received : row.total_sent, 3) }}</span>
            <span v-if="row.status === 'received' && Number(row.total_received) < Number(row.total_sent)" class="caption t-bad"> ({{ $t('ناقص {0}', [fmtNum(Number(row.total_sent) - Number(row.total_received), 3)]) }})</span>
            <span class="caption t-3"> · {{ $t('{0} سطر', [row.lines_count]) }}</span>
          </template>
          <template #empty><UiEmpty icon="truck" :title="$t('مفيش تحويلات')" :text="$t('لما تنقل بضاعة من مخزن لمخزن هتلاقي المستند هنا.')" /></template>
        </UiTable>
      </div>
      <div class="panel-foot">
        <span class="caption t-3">{{ $t('{0} تحويل', [total]) }}</span>
        <UiPagination :offset="offset" :limit="limit" :count="items.length" :total="total" @change="(o: number) => { offset = o; reload(); }" />
      </div>
    </section>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiButton, UiInput, UiSelect, UiTable, UiTabs, UiBadge, UiIcon, UiPagination, UiEmpty, UiAlert, fmtNum, fmtRel, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { useQueryState } from '../../shell/useQuery';
import { DOC_STATUS, DOC_TONE } from '../labels';
import { t } from '../../i18n';

const f = useQueryState({ status: 'all', warehouse_id: '', q: '' });
const meta = ref<any>(null); const items = ref<any[]>([]); const total = ref(0); const loading = ref(true);
const limit = 50; const offset = ref(0);
const warehouses = computed(() => meta.value?.warehouses || []);
const inTransit = computed(() => meta.value?.open?.in_transit || 0);
const whOptions = computed(() => [{ value: '', label: t('كل المخازن') }, ...warehouses.value.map((w: any) => ({ value: w.id, label: w.name }))]);
const statusTabs = computed(() => [
  { key: 'all', label: t('الكل') },
  { key: 'sent', label: t('في الطريق'), count: inTransit.value || undefined },
  { key: 'draft', label: t('مسودة') },
  { key: 'received', label: t('وصل') },
]);
const columns = computed(() => [
  { key: 'code', label: t('التحويل'), width: '160px' },
  { key: 'route', label: t('من وإلى') },
  { key: 'qty', label: t('الكمية'), num: true, align: 'end' as const, width: '180px' },
  { key: 'status', label: t('الحالة'), width: '120px' },
]);
async function reload() {
  loading.value = true;
  try { const r = await api.get('/api/v1/inventory/transfers' + qs({ ...f.value, limit, offset: offset.value })); items.value = r.items; total.value = r.total; }
  catch (e) { toast.error(errText(e)); } finally { loading.value = false; }
}
watch(() => [f.value.status, f.value.warehouse_id, f.value.q], () => { offset.value = 0; reload(); });
onMounted(async () => {
  try { meta.value = await api.get('/api/v1/inventory/meta'); } catch (e) { toast.error(errText(e)); }
  reload();
});
</script>
