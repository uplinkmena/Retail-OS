<template>
  <div class="stack lg">
    <PageHeader :title="$t('سجل المنصة')" :description="$t('كل ما يعمله فريق UPLINKO: دخول، إنشاء متاجر، إيقاف، كلمات مرور. متسلسل ومايتعدّلش.')" />
    <div class="filters"><UiInput v-model="q" icon="search" :placeholder="$t('ابحث')" class="grow" /></div>
    <section class="panel">
      <UiTable :columns="columns" :rows="items" :loading="loading" :empty-title="$t('لا توجد عمليات')">
        <template #cell-at="{ row }"><span class="sm num" :title="fmtDate(row.at, true)">{{ fmtRel(row.at) }}</span></template>
        <template #cell-action="{ row }"><span class="hstack"><span class="act-dot" :class="row.result" aria-hidden="true"></span><span class="mono ltr sm">{{ row.action }}</span></span></template>
        <template #cell-actor_label="{ row }"><span class="mono ltr sm">{{ row.actor_label }}</span></template>
        <template #cell-reason="{ row }"><span class="sm t-2">{{ row.reason || '—' }}</span></template>
      </UiTable>
      <div class="panel-foot"><UiPagination :offset="offset" :limit="50" :count="items.length" :total="total" @change="(o: number) => { offset = o; load(); }" /></div>
    </section>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiInput, UiTable, UiPagination, fmtDate, fmtRel } from '../../ui';
import { api, qs } from '../../api';
import { t } from '../../i18n';
const q = ref(''); const offset = ref(0); const items = ref<any[]>([]); const total = ref(0); const loading = ref(true);
const columns = computed(() => [{ key: 'at', label: t('الوقت'), width: '130px' }, { key: 'action', label: t('العملية') }, { key: 'actor_label', label: t('بواسطة') }, { key: 'target_label', label: t('العنصر') }, { key: 'reason', label: t('السبب') }]);
async function load() { try { const r = await api.get(`/api/v1/platform/audit${qs({ q: q.value, offset: offset.value, limit: 50 })}`); items.value = r.items; total.value = r.total; } finally { loading.value = false; } }
let tm: any; watch(q, () => { clearTimeout(tm); offset.value = 0; tm = setTimeout(load, 250); });
onMounted(load);
</script>
