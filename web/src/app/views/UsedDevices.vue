<template>
  <div class="stack lg">
    <PageHeader :title="$t('أجهزة المستعمل')" :description="$t('كل جهاز برقمه: اتشترى إمتى وبكام، حالته فين، واتصرف عليه إيه. ابحث بالـ IMEI أو الموديل أو امسح باركود الجهاز.')">
      <template #actions>
        <UiButton v-if="items.length" variant="secondary" icon="barcode" @click="labelList = items">{{ $t('اطبع ملصقات الـ {0} جهاز', [items.length]) }}</UiButton>
        <UiButton v-if="can('used.buy')" variant="primary" icon="plus" to="/used/buy">{{ $t('شراء جهاز') }}</UiButton>
      </template>
    </PageHeader>
    <section class="panel">
      <UiTabs v-model="f.status" :tabs="tabs" />
      <div class="panel-body row wrap">
        <label class="ug-scan" data-scan style="max-width:440px">
          <UiIcon name="search" :size="18" />
          <input v-model="f.q" type="search" autocomplete="off" :aria-label="$t('ابحث')" :placeholder="$t('IMEI أو سيريال أو موديل أو كود الجهاز')" @keydown.enter.prevent="apply" />
        </label>
        <UiSelect v-model="f.category" :options="[{ value: '', label: $t('كل الأنواع') }, ...options(UG_CATEGORY)]" style="max-width:180px" :aria-label="$t('النوع')" />
      </div>
      <div class="panel-body flush">
        <UiTable :columns="columns" :rows="items" :loading="loading" row-key="id" clickable @row-click="(r: any) => router.push(`/used/devices/${r.id}`)">
          <template #cell-device="{ row }">
            <span class="stack" style="gap:0">
              <strong class="sm">{{ deviceName(row) }}<span v-if="row.details" class="t-3"> · {{ row.details }}</span></strong>
              <span class="caption t-3"><span class="mono ltr">{{ row.code }}</span><template v-if="row.imei1 || row.serial"> · <span class="mono ltr">{{ row.imei1 || row.serial }}</span></template></span>
            </span>
          </template>
          <template #cell-grade="{ row }"><span class="sm">{{ UG_GRADE[row.grade] }}</span></template>
          <template #cell-status="{ row }"><UiBadge :tone="UG_TONE[row.status]" dot>{{ UG_STATUS[row.status] }}</UiBadge></template>
          <template #cell-cost="{ row }"><span class="num sm">{{ row.total_cost != null ? fmtDec(row.total_cost) : '—' }}</span></template>
          <template #cell-asking="{ row }"><span class="num sm">{{ row.asking != null ? fmtDec(row.asking) : '—' }}</span></template>
          <template #cell-created_at="{ row }"><span class="sm">{{ fmtDate(row.created_at) }}</span></template>
          <template #empty><UiEmpty icon="phone" :title="$t('مفيش أجهزة هنا')" :text="$t('الأجهزة بتدخل هنا من «شراء جهاز».')" /></template>
        </UiTable>
      </div>
      <div class="panel-foot">
        <span class="caption t-3">{{ $t('{0} جهاز', [total]) }}</span>
        <UiPagination :offset="offset" :limit="limit" :count="items.length" :total="total" @change="(o: number) => { offset = o; reload(); }" />
      </div>
    </section>
    <UsedLabelDialog :devices="labelList" @close="labelList = null" />
  </div>
</template>
<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiBadge, UiButton, UiEmpty, UiIcon, UiPagination, UiSelect, UiTable, UiTabs, fmtDate, fmtDec, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { can } from '../session';
import { useQueryState } from '../../shell/useQuery';
import { t } from '../../i18n';
import { UG_CATEGORY, UG_GRADE, UG_STATUS, UG_TONE, deviceName, options, useUsedBranch } from '../used';
import UsedLabelDialog from '../components/UsedLabelDialog.vue';
import '../used.css';
const labelList = ref<any[] | null>(null);

/** The used devices, by where they are in their life: in the shop, ready to sell, on the bench, gone. */
const router = useRouter();
const { branchId, ready } = useUsedBranch();
const f = useQueryState({ status: 'in_shop', q: '', category: '' });
const items = ref<any[]>([]); const total = ref(0); const loading = ref(true);
const limit = 50; const offset = ref(0);
const tabs = computed(() => [
  { key: 'in_shop', label: t('في المحل') }, { key: 'available', label: t('جاهز للبيع') }, { key: 'work', label: t('تحت الفحص والصيانة') },
  { key: 'sold', label: UG_STATUS.sold }, { key: 'returned,written_off', label: t('رجع أو اتشطب') },
]);
const columns = computed(() => [
  { key: 'device', label: t('الجهاز') },
  { key: 'grade', label: t('الحالة'), width: '110px' },
  { key: 'status', label: t('الموقف'), width: '140px' },
  ...(can('used.profit') || can('used.buy') ? [{ key: 'cost', label: t('التكلفة'), num: true, align: 'end' as const, width: '110px' }] : []),
  { key: 'asking', label: t('سعر البيع'), num: true, align: 'end' as const, width: '110px' },
  { key: 'created_at', label: t('دخل'), width: '110px' },
]);
async function reload() {
  loading.value = true;
  try {
    const r = await api.get('/api/v1/used/devices' + qs({ status: f.value.status || undefined, q: f.value.q || undefined, category: f.value.category || undefined, branch_id: branchId.value || undefined, limit, offset: offset.value }));
    items.value = r.items; total.value = r.total;
  } catch (e) { toast.error(errText(e)); } finally { loading.value = false; }
}
function apply() { offset.value = 0; reload(); }
watch(() => [f.value.status, f.value.category, branchId.value], apply);
ready().then(reload);
</script>
