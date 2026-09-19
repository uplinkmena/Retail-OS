<template>
  <div class="stack lg">
    <PageHeader :title="$t('التشغيلات والصلاحية')" :description="$t('كل تشغيلة وتاريخ انتهائها. الصرف بيبدأ من الأقرب انتهاءً تلقائيًا، واللي خلص تقدر تعدمه بضغطة.')">
      <template #actions>
        <UiButton v-if="selected.length && meta?.can.adjust" variant="danger" icon="trash" :loading="busy" @click="writeOff">{{ $t('إعدام {0} تشغيلة', [selected.length]) }}</UiButton>
      </template>
    </PageHeader>

    <div class="grid auto-4">
      <UiStat :label="$t('منتهي')" :value="counts.expired" :tone="counts.expired ? 'danger' : 'neutral'" />
      <UiStat :label="$t('قرب ينتهي')" :value="counts.near_expiry" :tone="counts.near_expiry ? 'warning' : 'neutral'" :hint="$t('خلال {0} يوم', [nearDays])" />
      <UiStat :label="$t('تشغيلات معروضة')" :value="total" />
      <UiStat v-if="showCost" :label="$t('قيمة المحدد')" :value="fmtMoney(selectedValue, currency)" />
    </div>

    <section class="panel">
      <div class="panel-head wrap">
        <div class="hstack grow">
          <UiSelect v-if="warehouses.length > 1" v-model="f.warehouse_id" :options="whOptions" style="max-width:220px" />
          <UiInput v-model="f.q" icon="search" class="grow" :placeholder="$t('اسم الصنف أو رقم التشغيلة')" @enter="reload" />
        </div>
      </div>
      <UiTabs v-model="f.state" :tabs="stateTabs" />
      <div class="panel-body flush">
        <UiTable :columns="columns" :rows="items" :loading="loading" row-key="id">
          <template #cell-pick="{ row }">
            <input v-if="meta?.can.adjust" type="checkbox" :checked="selected.includes(row.id)" :aria-label="$t('اختيار')" @change="toggle(row)" />
          </template>
          <template #cell-name="{ row }">
            <span class="hstack">
              <ProductThumb :src="row.thumb" :name="row.name" size="sm" />
              <span class="stack" style="gap:0">
                <strong class="sm">{{ row.name }}<span v-if="row.variant_name" class="t-2"> — {{ row.variant_name }}</span></strong>
                <span class="caption t-3">{{ row.warehouse_name }}<template v-if="row.batch_no"> · <span class="mono ltr">{{ row.batch_no }}</span></template></span>
              </span>
            </span>
          </template>
          <template #cell-expires_on="{ row }">
            <UiBadge :tone="row.days_left < 0 ? 'danger' : row.days_left <= nearDays ? 'warning' : 'neutral'">{{ fmtDate(row.expires_on) }}</UiBadge>
            <span class="caption t-3"> {{ row.days_left < 0 ? $t('عدّى بـ {0} يوم', [-row.days_left]) : $t('فاضل {0} يوم', [row.days_left]) }}</span>
          </template>
          <template #cell-qty="{ row }"><span class="num">{{ fmtNum(row.qty, 3) }}</span></template>
          <template #cell-value="{ row }">{{ row.unit_cost ? fmtMoney(Number(row.qty) * Number(row.unit_cost), currency) : '—' }}</template>
          <template #empty><UiEmpty icon="clock" :title="$t('مفيش تشغيلات هنا')" :text="$t('التشغيلات بتتسجل وقت استلام البضاعة للأصناف اللي ليها صلاحية.')" /></template>
        </UiTable>
      </div>
      <div class="panel-foot">
        <span class="caption t-3">{{ $t('{0} تشغيلة', [total]) }}</span>
        <UiPagination :offset="offset" :limit="limit" :count="items.length" :total="total" @change="(o: number) => { offset = o; reload(); }" />
      </div>
    </section>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import ProductThumb from '../components/ProductThumb.vue';
import { UiButton, UiInput, UiSelect, UiTable, UiTabs, UiBadge, UiStat, UiPagination, UiEmpty, fmtNum, fmtDate, fmtMoney, toast, prompt } from '../../ui';
import { api, errText, qs } from '../../api';
import { me } from '../session';
import { useQueryState } from '../../shell/useQuery';
import { t } from '../../i18n';

const f = useQueryState({ warehouse_id: '', state: 'near', q: '' });
const meta = ref<any>(null); const items = ref<any[]>([]); const total = ref(0); const loading = ref(true); const busy = ref(false);
const counts = ref<any>({ expired: 0, near_expiry: 0 }); const nearDays = ref(30);
const selected = ref<string[]>([]);
const limit = 50; const offset = ref(0);
const currency = computed(() => meta.value?.currency || me.value?.tenant.currency || 'EGP');
const showCost = computed(() => !!meta.value?.can.cost);
const warehouses = computed(() => meta.value?.warehouses || []);
const whOptions = computed(() => [{ value: '', label: t('كل المخازن') }, ...warehouses.value.map((w: any) => ({ value: w.id, label: w.name }))]);
const stateTabs = computed(() => [
  { key: 'expired', label: t('منتهي'), count: counts.value.expired || undefined },
  { key: 'near', label: t('قرب ينتهي'), count: counts.value.near_expiry || undefined },
  { key: 'ok', label: t('سليم') },
  { key: 'all', label: t('الكل') },
]);
const columns = computed(() => [
  ...(meta.value?.can.adjust ? [{ key: 'pick', label: '', width: '40px' }] : []),
  { key: 'name', label: t('الصنف') },
  { key: 'expires_on', label: t('تاريخ الانتهاء'), width: '230px' },
  { key: 'qty', label: t('الكمية'), num: true, align: 'end' as const, width: '110px' },
  ...(showCost.value ? [{ key: 'value', label: t('القيمة'), num: true, align: 'end' as const, width: '120px' }] : []),
]);
const selectedValue = computed(() => items.value.filter((x) => selected.value.includes(x.id)).reduce((n, x) => n + Number(x.qty) * Number(x.unit_cost || 0), 0));
function toggle(row: any) { selected.value = selected.value.includes(row.id) ? selected.value.filter((x) => x !== row.id) : [...selected.value, row.id]; }

async function reload() {
  loading.value = true;
  try {
    const r = await api.get('/api/v1/inventory/batches' + qs({ ...f.value, limit, offset: offset.value }));
    items.value = r.items; total.value = r.total; nearDays.value = r.near_expiry_days;
    selected.value = selected.value.filter((id) => r.items.some((x: any) => x.id === id));
  } catch (e) { toast.error(errText(e)); } finally { loading.value = false; }
}
async function loadCounts() { try { counts.value = (await api.get('/api/v1/inventory/alerts' + qs({ warehouse_id: f.value.warehouse_id }))).counts; } catch { /* the tabs still work without counts */ } }
async function writeOff() {
  const picked = items.value.filter((x) => selected.value.includes(x.id));
  const warehouses = new Set(picked.map((x) => x.warehouse_id));
  if (warehouses.size > 1) return toast.error(t('اختار تشغيلات من مخزن واحد في المرة'));
  const reason = await prompt({
    title: t('إعدام {0} تشغيلة؟', [picked.length]),
    message: t('هيتخصم {0} من المخزون وتتسجل تسوية «منتهي الصلاحية».', [fmtNum(picked.reduce((n, x) => n + Number(x.qty), 0), 3)]),
    label: t('السبب'), confirmLabel: t('إعدام'), danger: true,
  });
  if (reason === null) return;
  busy.value = true;
  try {
    const r = await api.post('/api/v1/inventory/batches/write-off', { batch_ids: selected.value, reason: reason || null });
    toast.success(t('اتعملت التسوية {0}', [r.code]));
    selected.value = []; await Promise.all([reload(), loadCounts()]);
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
watch(() => [f.value.state, f.value.warehouse_id, f.value.q], () => { offset.value = 0; reload(); loadCounts(); });
onMounted(async () => {
  try { meta.value = await api.get('/api/v1/inventory/meta'); } catch (e) { toast.error(errText(e)); }
  await Promise.all([reload(), loadCounts()]);
});
</script>
