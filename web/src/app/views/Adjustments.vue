<template>
  <div class="stack lg">
    <PageHeader :title="$t('تسويات المخزون')" :description="$t('استلام بضاعة، تالف، فاقد، منتهي الصلاحية أو تصحيح. كل تسوية بتتسجل باسم اللي عملها وسببها.')">
      <template #actions>
        <UiButton v-if="meta?.can.adjust" variant="primary" icon="plus" @click="$router.push('/stock/adjustments/new')">{{ $t('تسوية جديدة') }}</UiButton>
      </template>
    </PageHeader>

    <UiAlert v-if="pending && meta?.can.approve" tone="warning" :title="$t('{0} تسوية مستنية موافقتك', [pending])">
      <div class="stack sm-gap">{{ $t('التسويات اللي قيمتها فوق الحد بتستنى موافقة مدير قبل ما تتسجل.') }}
        <UiButton size="sm" class="self-start" @click="f.status = 'pending'">{{ $t('عرضهم') }}</UiButton></div>
    </UiAlert>

    <section class="panel">
      <div class="panel-head wrap">
        <div class="hstack grow">
          <UiSelect v-if="warehouses.length > 1" v-model="f.warehouse_id" :options="whOptions" style="max-width:220px" />
          <UiSelect v-model="f.kind" :options="kindOptions" style="max-width:200px" />
          <UiInput v-model="f.q" icon="search" class="grow" :placeholder="$t('رقم التسوية أو السبب')" @enter="reload" />
        </div>
      </div>
      <UiTabs v-model="f.status" :tabs="statusTabs" />
      <div class="panel-body flush">
        <UiTable :columns="columns" :rows="items" :loading="loading" row-key="id" clickable @row-click="(r: any) => $router.push(`/stock/adjustments/${r.id}`)">
          <template #cell-code="{ row }">
            <span class="stack" style="gap:0">
              <strong class="mono ltr" style="text-align:start">{{ row.code }}</strong>
              <span class="caption t-3">{{ row.warehouse_name }} · {{ fmtRel(row.created_at) }}</span>
            </span>
          </template>
          <template #cell-kind="{ row }"><UiBadge :tone="dirOf(row.kind) > 0 ? 'success' : 'neutral'">{{ KINDS[row.kind] || row.kind }}</UiBadge></template>
          <template #cell-status="{ row }"><UiBadge :tone="DOC_TONE[row.status]">{{ DOC_STATUS[row.status] || row.status }}</UiBadge></template>
          <template #cell-total_qty="{ row }"><span class="num pm" :class="Number(row.total_qty) > 0 ? 't-ok' : 't-bad'">{{ fmtSigned(row.total_qty) }}</span><span class="caption t-3"> · {{ $t('{0} سطر', [row.lines_count]) }}</span></template>
          <template #cell-total_value="{ row }">{{ fmtMoney(row.total_value, currency) }}</template>
          <template #cell-reason="{ row }"><span class="caption truncate">{{ row.reason || '—' }}</span></template>
          <template #empty><UiEmpty icon="layers" :title="$t('مفيش تسويات')" :text="$t('أول استلام بضاعة أو أول تالف هيظهر هنا.')" /></template>
        </UiTable>
      </div>
      <div class="panel-foot">
        <span class="caption t-3">{{ $t('{0} تسوية', [total]) }}</span>
        <UiPagination :offset="offset" :limit="limit" :count="items.length" :total="total" @change="(o: number) => { offset = o; reload(); }" />
      </div>
    </section>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiButton, UiInput, UiSelect, UiTable, UiTabs, UiBadge, UiPagination, UiEmpty, UiAlert, fmtMoney, fmtRel, fmtSigned, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { me } from '../session';
import { useQueryState } from '../../shell/useQuery';
import { ADJUST_KINDS as KINDS, ADJUST_KIND_LIST, DOC_STATUS, DOC_TONE } from '../labels';
import { t } from '../../i18n';

const f = useQueryState({ status: 'all', kind: '', warehouse_id: '', q: '' });
const meta = ref<any>(null); const items = ref<any[]>([]); const total = ref(0); const loading = ref(true);
const limit = 50; const offset = ref(0);
const currency = computed(() => meta.value?.currency || me.value?.tenant.currency || 'EGP');
const warehouses = computed(() => meta.value?.warehouses || []);
const pending = computed(() => meta.value?.open?.pending_adjustments || 0);
const whOptions = computed(() => [{ value: '', label: t('كل المخازن') }, ...warehouses.value.map((w: any) => ({ value: w.id, label: w.name }))]);
const kindOptions = computed(() => [{ value: '', label: t('كل الأنواع') }, ...ADJUST_KIND_LIST.map((k) => ({ value: k.value, label: k.label }))]);
const statusTabs = computed(() => [
  { key: 'all', label: t('الكل') },
  { key: 'pending', label: t('مستني موافقة'), count: pending.value || undefined },
  { key: 'posted', label: t('مسجّل') },
  { key: 'draft', label: t('مسودة') },
  { key: 'rejected', label: t('مرفوض') },
]);
const columns = computed(() => [
  { key: 'code', label: t('التسوية') },
  { key: 'kind', label: t('النوع'), width: '150px' },
  { key: 'total_qty', label: t('الكمية'), num: true, align: 'end' as const, width: '150px' },
  ...(meta.value?.can.cost ? [{ key: 'total_value', label: t('القيمة'), num: true, align: 'end' as const, width: '130px' }] : []),
  { key: 'reason', label: t('السبب') },
  { key: 'status', label: t('الحالة'), width: '130px' },
]);
const dirOf = (k: string) => ADJUST_KIND_LIST.find((x) => x.value === k)?.dir ?? 0;

async function reload() {
  loading.value = true;
  try { const r = await api.get('/api/v1/inventory/adjustments' + qs({ ...f.value, limit, offset: offset.value })); items.value = r.items; total.value = r.total; }
  catch (e) { toast.error(errText(e)); } finally { loading.value = false; }
}
watch(() => [f.value.status, f.value.kind, f.value.warehouse_id, f.value.q], () => { offset.value = 0; reload(); });
onMounted(async () => {
  try { meta.value = await api.get('/api/v1/inventory/meta'); } catch (e) { toast.error(errText(e)); }
  reload();
});
</script>
