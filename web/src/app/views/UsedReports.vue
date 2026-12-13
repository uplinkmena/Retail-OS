<template>
  <div class="stack lg">
    <PageHeader :title="$t('تقارير المستعمل')" :description="$t('كل تقرير بأرقام المستعمل بس. تقدر تفتحه في Excel أو تطبعه.')">
      <template #actions>
        <UiButton variant="secondary" icon="printer" :to="printTo">{{ $t('اطبع') }}</UiButton>
        <a v-if="can('used.export')" class="ui-btn primary" :href="csvUrl" download><UiIcon name="download" :size="16" />{{ $t('Excel') }}</a>
      </template>
    </PageHeader>
    <section class="panel">
      <UiTabs v-model="f.kind" :tabs="tabs" />
      <div class="panel-body row wrap">
        <UiInput v-model="f.from" type="date" :aria-label="$t('من')" style="max-width:170px" />
        <UiInput v-model="f.to" type="date" :aria-label="$t('إلى')" style="max-width:170px" />
        <span class="caption t-3">{{ HINT[f.kind] }}</span>
      </div>
      <div class="panel-body flush">
        <UiTable :columns="cols" :rows="d?.rows || []" :loading="loading" row-key="__i">
          <template v-for="c in numCols" :key="c.key" #[`cell-${c.key}`]="{ row }"><span class="num sm">{{ fmtNum(row[c.key], 2) }}</span></template>
          <template #empty><UiEmpty icon="chart" :title="$t('مفيش أرقام في الفترة دي')" /></template>
        </UiTable>
      </div>
      <div v-if="d && Object.keys(d.totals).length" class="panel-foot">
        <strong class="sm">{{ $t('الإجمالي') }}</strong>
        <span v-for="c in numCols.filter((x) => d.totals[x.key] != null)" :key="c.key" class="caption">{{ c.label }}: <strong class="num">{{ fmtNum(d.totals[c.key], 2) }}</strong></span>
      </div>
    </section>
  </div>
</template>
<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiButton, UiEmpty, UiIcon, UiInput, UiTable, UiTabs, fmtNum, storeDay, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { can, me } from '../session';
import { useQueryState } from '../../shell/useQuery';
import { t } from '../../i18n';
import '../used.css';

/** The used-goods business's reports for a period: each one on screen, in Excel, or on paper. */
const tz = me.value?.tenant.timezone || 'Africa/Cairo';
const f = useQueryState({ kind: 'sales', from: storeDay(tz).slice(0, 8) + '01', to: storeDay(tz) });
const d = ref<any>(null); const loading = ref(true);
const tabs = [
  { key: 'sales', label: t('المبيعات') }, { key: 'purchases', label: t('المشتريات') }, { key: 'stock', label: t('الأجهزة في المحل') }, { key: 'returns', label: t('المرتجعات') },
  { key: 'box', label: t('الخزنة') }, { key: 'expenses', label: t('المصروفات') }, { key: 'people', label: t('الحسابات') }, { key: 'staff', label: t('الموظفين') },
];
const HINT: Record<string, string> = {
  sales: t('كل جهاز اتباع: سعره وتكلفته وربحه وضمانه'), purchases: t('فواتير الشراء والباقي للبائعين'), stock: t('الأجهزة اللي في المحل دلوقتي وبقالها قد إيه'),
  returns: t('اللي رجع من مشترين واللي رجع لبائعين'), box: t('كل حركة في خزنة المستعمل'), expenses: t('المصروفات بالبند'), people: t('مين عليه ومين ليه دلوقتي'), staff: t('كل موظف اشترى وباع قد إيه'),
};
const cols = computed(() => (d.value?.columns || []).map((c: any) => ({ key: c.key, label: t(c.label), ...(c.num ? { num: true, align: 'end' as const } : {}) })));
const numCols = computed(() => (d.value?.columns || []).filter((c: any) => c.num).map((c: any) => ({ key: c.key, label: t(c.label) })));
const params = computed(() => qs({ from: f.value.from, to: f.value.to }));
const csvUrl = computed(() => `/api/v1/used/reports/${f.value.kind}${params.value}${params.value ? '&' : '?'}format=csv`);
const printTo = computed(() => `/used/reports/print${qs({ kind: f.value.kind, from: f.value.from, to: f.value.to })}`);
async function load() {
  loading.value = true;
  try { const r = await api.get(`/api/v1/used/reports/${f.value.kind}${params.value}`); r.rows = r.rows.map((x: any, i: number) => ({ ...x, __i: i })); d.value = r; }
  catch (e) { toast.error(errText(e)); } finally { loading.value = false; }
}
watch(() => [f.value.kind, f.value.from, f.value.to], load);
load();
</script>
