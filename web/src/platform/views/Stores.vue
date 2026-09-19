<template>
  <div class="stack lg">
    <PageHeader :title="$t('المتاجر')" :description="$t('كل متجر معزول تمامًا عن غيره: بياناته وموظفينه وإعداداته.')">
      <template #actions><UiButton variant="primary" icon="plus" to="/platform/stores/new">{{ $t('متجر جديد') }}</UiButton></template>
    </PageHeader>
    <div class="filters">
      <UiInput v-model="f.q" icon="search" :placeholder="$t('ابحث بالاسم أو الرابط أو الكود أو التليفون')" class="grow" />
      <UiSelect v-model="f.status" :options="[{ value: '', label: $t('كل الحالات') }, { value: 'active', label: $t('نشط') }, { value: 'suspended', label: $t('موقوف') }, { value: 'archived', label: $t('مؤرشف') }]" />
      <UiSelect v-model="f.template" :options="[{ value: '', label: $t('كل الأنشطة') }, ...templates.map((x) => ({ value: x.code, label: x.ar }))]" />
    </div>
    <UiError v-if="error" @retry="load" />
    <section v-else class="panel">
      <UiTable :columns="columns" :rows="items" :loading="loading" clickable @row-click="(r: any) => router.push(`/platform/stores/${r.id}`)" :empty-title="$t('لا توجد متاجر')">
        <template #cell-name="{ row }"><span class="stack" style="gap:0"><strong>{{ row.name }}</strong><span class="caption t-3 mono ltr" style="text-align:start">{{ row.code }} · {{ row.slug }}</span></span></template>
        <template #cell-status="{ row }"><UiStatus :status="row.status" /></template>
        <template #cell-created_at="{ row }"><span class="sm t-2">{{ fmtDate(row.created_at) }}</span></template>
      </UiTable>
      <div class="panel-foot"><UiPagination :offset="f.offset" :limit="50" :count="items.length" :total="total" @change="(o: number) => (f.offset = o)" /></div>
    </section>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiButton, UiInput, UiSelect, UiTable, UiStatus, UiPagination, UiError, fmtDate } from '../../ui';
import { api, qs } from '../../api';
import { useQueryState } from '../../shell/useQuery';
import { t } from '../../i18n';
const router = useRouter();
const f = useQueryState({ q: '', status: '', template: '', offset: 0 });
const items = ref<any[]>([]); const total = ref(0); const loading = ref(true); const error = ref<any>(null); const templates = ref<any[]>([]);
const columns = computed(() => [{ key: 'name', label: t('المتجر') }, { key: 'template_name', label: t('النشاط') }, { key: 'city', label: t('المدينة') }, { key: 'branches', label: t('فروع'), num: true }, { key: 'staff', label: t('موظفين'), num: true }, { key: 'status', label: t('الحالة') }, { key: 'created_at', label: t('أُنشئ') }]);
async function load() { error.value = null; try { const r = await api.get(`/api/v1/platform/tenants${qs({ ...f.value, limit: 50 })}`); items.value = r.items; total.value = r.total; } catch (e) { error.value = e; } finally { loading.value = false; } }
let tm: any; watch(f, () => { clearTimeout(tm); tm = setTimeout(load, 250); }, { deep: true });
onMounted(async () => { load(); templates.value = (await api.get('/api/v1/platform/catalog')).templates; });
</script>
