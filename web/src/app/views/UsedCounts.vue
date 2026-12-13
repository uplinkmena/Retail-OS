<template>
  <div class="stack lg">
    <PageHeader :title="$t('جرد المستعمل')" :description="$t('بتمسح كل جهاز موجود على الرف، والبرنامج يقولك الناقص والزيادة. مفيش حاجة بتتغير في الدفاتر غير لما حد معاه الصلاحية يعتمد الجرد.')">
      <template #actions>
        <UiSelect v-if="branchOptions.length > 1" v-model="branchId" :options="branchOptions" style="max-width:200px" :aria-label="$t('الفرع')" />
        <UiButton v-if="can('used.count')" variant="primary" icon="barcode" :loading="busy" @click="start">{{ $t('ابدأ جرد') }}</UiButton>
      </template>
    </PageHeader>
    <section class="panel">
      <div class="panel-body flush">
        <UiTable :columns="columns" :rows="items" :loading="loading" row-key="id" clickable @row-click="(r: any) => router.push(`/used/counts/${r.id}`)">
          <template #cell-code="{ row }"><span class="stack" style="gap:0"><strong class="mono ltr sm" style="text-align:start">{{ row.code }}</strong><span class="caption t-3">{{ fmtDate(row.created_at, true) }} · {{ row.by_label }}</span></span></template>
          <template #cell-status="{ row }"><UiBadge :tone="TONE[row.status]" dot>{{ UG_COUNT_STATUS[row.status] }}</UiBadge></template>
          <template #cell-progress="{ row }"><span class="num sm">{{ row.found }} / {{ row.expected }}</span></template>
          <template #empty><UiEmpty icon="barcode" :title="$t('مفيش جرد لسه')" :text="$t('ابدأ جرد، وامسح كل جهاز على الرف.')" /></template>
        </UiTable>
      </div>
    </section>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiBadge, UiButton, UiEmpty, UiSelect, UiTable, fmtDate, toast } from '../../ui';
import { api, errText } from '../../api';
import { can } from '../session';
import { t } from '../../i18n';
import { UG_COUNT_STATUS, useUsedBranch } from '../used';
import '../used.css';

/** The stocktakes of the used devices: each one opens on its own page, where the devices are scanned. */
const router = useRouter();
const { branchId, branchOptions, ready } = useUsedBranch();
const items = ref<any[]>([]); const loading = ref(true); const busy = ref(false);
const TONE: Record<string, any> = { open: 'primary', submitted: 'warning', approved: 'success', cancelled: 'neutral' };
const columns = computed(() => [
  { key: 'code', label: t('الجرد'), width: '220px' }, { key: 'branch_name', label: t('الفرع') },
  { key: 'progress', label: t('لقينا'), num: true, align: 'end' as const, width: '110px' }, { key: 'status', label: t('الحالة'), width: '150px' },
]);
async function load() {
  loading.value = true;
  try { items.value = (await api.get('/api/v1/used/counts')).items; } catch (e) { toast.error(errText(e)); } finally { loading.value = false; }
}
async function start() {
  busy.value = true;
  try { const ct = await api.post('/api/v1/used/counts', { branch_id: branchId.value }); router.push(`/used/counts/${ct.id}`); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
onMounted(async () => { await ready(); await load(); });
</script>
