<template>
  <div class="stack lg">
    <PageHeader :title="$t('الجرد')" :description="$t('اعدّ اللي على الرف، والنظام يحسب الفرق ويصلّح الرصيد. الفرق بيتحسب وقت التسجيل، فالبيع اللي حصل أثناء الجرد مابيضيعش.')">
      <template #actions><UiButton v-if="meta?.can.count" variant="primary" icon="plus" @click="newOpen = true">{{ $t('جرد جديد') }}</UiButton></template>
    </PageHeader>

    <section class="panel">
      <UiTabs v-model="f.status" :tabs="statusTabs" />
      <div class="panel-body flush">
        <UiTable :columns="columns" :rows="items" :loading="loading" row-key="id" clickable @row-click="(r: any) => $router.push(`/stock/counts/${r.id}`)">
          <template #cell-code="{ row }">
            <span class="stack" style="gap:0">
              <strong class="mono ltr" style="text-align:start">{{ row.code }}</strong>
              <span class="caption t-3">{{ row.name || SCOPES[row.scope] }} · {{ row.warehouse_name }} · {{ fmtRel(row.created_at) }}</span>
            </span>
          </template>
          <template #cell-progress="{ row }">
            <span class="num">{{ row.done }}/{{ row.lines_count }}</span>
            <span class="meter" aria-hidden="true"><i :style="{ width: pct(row.done, row.lines_count) + '%' }"></i></span>
          </template>
          <template #cell-diff_qty="{ row }"><span v-if="row.status !== 'posted'" class="t-3">—</span><span v-else class="num pm" :class="Number(row.diff_qty) < 0 ? 't-bad' : Number(row.diff_qty) > 0 ? 't-ok' : ''">{{ fmtSigned(row.diff_qty) }}</span></template>
          <template #cell-status="{ row }"><UiBadge :tone="DOC_TONE[row.status]">{{ DOC_STATUS[row.status] || row.status }}</UiBadge></template>
          <template #empty><UiEmpty icon="layers" :title="$t('مفيش جرد')" :text="$t('ابدأ جرد لمخزن كامل أو لتصنيف معين.')" /></template>
        </UiTable>
      </div>
      <div class="panel-foot">
        <span class="caption t-3">{{ $t('{0} جرد', [total]) }}</span>
        <UiPagination :offset="offset" :limit="limit" :count="items.length" :total="total" @change="(o: number) => { offset = o; reload(); }" />
      </div>
    </section>

    <UiModal :open="newOpen" :title="$t('جرد جديد')" size="sm" @close="newOpen = false">
      <div class="stack">
        <UiField :label="$t('المخزن')" required v-slot="x"><UiSelect :id="x.id" v-model="form.warehouse_id" :options="whOptions" /></UiField>
        <UiField :label="$t('اسم الجرد')" v-slot="x"><UiInput :id="x.id" v-model="form.name" :placeholder="$t('مثال: جرد آخر الشهر')" /></UiField>
        <UiField :label="$t('النطاق')" v-slot="x"><UiSelect :id="x.id" v-model="form.scope" :options="scopeOptions" /></UiField>
        <UiField v-if="form.scope === 'category'" :label="$t('التصنيف')" required v-slot="x"><UiSelect :id="x.id" v-model="form.scope_id" :options="categoryOptions" /></UiField>
        <UiField v-if="form.scope === 'brand'" :label="$t('الماركة')" required v-slot="x"><UiSelect :id="x.id" v-model="form.scope_id" :options="brandOptions" /></UiField>
        <p class="caption t-3">{{ $t('مينفعش يكون فيه أكتر من جرد مفتوح على نفس المخزن.') }}</p>
      </div>
      <template #footer><UiButton variant="primary" :loading="busy" @click="create">{{ $t('ابدأ الجرد') }}</UiButton><UiButton variant="ghost" @click="newOpen = false">{{ $t('إلغاء') }}</UiButton></template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiButton, UiInput, UiSelect, UiField, UiModal, UiTable, UiTabs, UiBadge, UiPagination, UiEmpty, fmtRel, fmtSigned, pct, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { useQueryState } from '../../shell/useQuery';
import { DOC_STATUS, DOC_TONE } from '../labels';
import { t } from '../../i18n';

const router = useRouter();
const f = useQueryState({ status: 'all' });
const meta = ref<any>(null); const cat = ref<any>(null); const items = ref<any[]>([]); const total = ref(0);
const loading = ref(true); const busy = ref(false); const newOpen = ref(false);
const limit = 50; const offset = ref(0);
const form = reactive({ warehouse_id: '', name: '', scope: 'full', scope_id: '' });
const SCOPES: Record<string, string> = { full: t('المخزن كامل'), category: t('تصنيف'), brand: t('ماركة'), selection: t('أصناف محددة') };
const whOptions = computed(() => (meta.value?.warehouses || []).map((w: any) => ({ value: w.id, label: w.name })));
const scopeOptions = [{ value: 'full', label: SCOPES.full }, { value: 'category', label: SCOPES.category }, { value: 'brand', label: SCOPES.brand }];
const categoryOptions = computed(() => (cat.value?.categories || []).map((c: any) => ({ value: c.id, label: c.name })));
const brandOptions = computed(() => (cat.value?.brands || []).map((b: any) => ({ value: b.id, label: b.name })));
const statusTabs = computed(() => [
  { key: 'all', label: t('الكل') },
  { key: 'open', label: t('مفتوح'), count: meta.value?.open?.open_counts || undefined },
  { key: 'posted', label: t('مسجّل') },
]);
const columns = computed(() => [
  { key: 'code', label: t('الجرد') },
  { key: 'progress', label: t('اتعدّ'), align: 'end' as const, width: '160px' },
  { key: 'diff_qty', label: t('الفرق'), num: true, align: 'end' as const, width: '110px' },
  { key: 'status', label: t('الحالة'), width: '120px' },
]);
async function reload() {
  loading.value = true;
  try { const r = await api.get('/api/v1/inventory/counts' + qs({ ...f.value, limit, offset: offset.value })); items.value = r.items; total.value = r.total; }
  catch (e) { toast.error(errText(e)); } finally { loading.value = false; }
}
async function create() {
  if (!form.warehouse_id) return toast.error(t('اختار المخزن'));
  if (form.scope !== 'full' && !form.scope_id) return toast.error(t('اختار التصنيف أو الماركة'));
  busy.value = true;
  try {
    const r = await api.post('/api/v1/inventory/counts', { warehouse_id: form.warehouse_id, name: form.name || null, scope: form.scope, scope_id: form.scope === 'full' ? null : form.scope_id });
    toast.success(t('اتفتح جرد بـ {0} صنف', [r.lines]));
    router.push(`/stock/counts/${r.id}`);
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
watch(() => f.value.status, () => { offset.value = 0; reload(); });
onMounted(async () => {
  try {
    meta.value = await api.get('/api/v1/inventory/meta');
    form.warehouse_id = meta.value.warehouses[0]?.id || '';
    cat.value = await api.get('/api/v1/catalog/meta');
  } catch (e) { toast.error(errText(e)); }
  reload();
});
</script>
<style>
.meter{display:block;height:4px;border-radius:2px;background:var(--tile-3);overflow:hidden;margin-top:4px}
.meter i{display:block;height:100%;background:var(--brand)}
</style>
