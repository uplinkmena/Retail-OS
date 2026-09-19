<template>
  <div class="stack lg">
    <PageHeader :title="$t('سجل التدقيق')" :description="$t('كل عملية حساسة بتتسجل: مين عمل إيه، إمتى، ومن أي جهاز، وإيه اللي اتغيّر. السجل متسلسل ومايتعدّلش.')">
      <template #actions>
        <UiButton icon="shield_check" :loading="verifying" @click="verify">{{ $t('تحقق من سلامة السجل') }}</UiButton>
        <UiButton v-if="can('audit.export')" icon="download" @click="exportCsv">{{ $t('تصدير CSV') }}</UiButton>
      </template>
    </PageHeader>
    <UiAlert v-if="check" :tone="check.ok ? 'success' : 'danger'">{{ check.ok ? $t('السجل سليم: {0} عملية متسلسلة ولم يتم التلاعب بأي منها.', [check.checked]) : $t('تنبيه: السجل مكسور عند العملية رقم {0}.', [check.brokenAt]) }}</UiAlert>
    <div class="filters">
      <UiInput v-model="f.q" icon="search" :placeholder="$t('ابحث بالموظف أو العنصر')" class="grow" />
      <UiSelect v-model="f.action" :options="[{ value: '', label: $t('كل العمليات') }, ...ACTION_OPTIONS]" />
      <UiSelect v-model="f.result" :options="[{ value: '', label: $t('كل النتائج') }, { value: 'ok', label: $t('نجحت') }, { value: 'denied', label: $t('مرفوضة') }]" />
    </div>
    <UiError v-if="error" @retry="load" />
    <section v-else class="panel">
      <UiTable :columns="columns" :rows="items" :loading="loading" clickable @row-click="(r: any) => (sel = r)" :empty-title="$t('لا توجد عمليات')">
        <template #cell-at="{ row }"><span class="sm num" :title="fmtDate(row.at, true)">{{ fmtRel(row.at) }}</span></template>
        <template #cell-action="{ row }"><span class="hstack"><span class="act-dot" :class="row.result" aria-hidden="true"></span>{{ actionLabel(row.action) }}</span></template>
        <template #cell-actor_label="{ row }"><span class="mono ltr sm">{{ row.actor_label }}</span></template>
        <template #cell-target_label="{ row }"><span class="sm t-2">{{ row.target_label || '—' }}</span></template>
      </UiTable>
      <div class="panel-foot"><UiPagination :offset="f.offset" :limit="50" :count="items.length" :total="total" @change="(o: number) => (f.offset = o)" /></div>
    </section>
    <UiDrawer :open="!!sel" :title="sel ? actionLabel(sel.action) : ''" :subtitle="sel ? fmtDate(sel.at, true) : ''" width="600px" @close="sel = null">
      <div v-if="sel" class="stack">
        <dl class="kv">
          <dt>{{ $t('بواسطة') }}</dt><dd class="mono ltr">{{ sel.actor_label }}</dd>
          <dt>{{ $t('النتيجة') }}</dt><dd><UiStatus :status="sel.result" /> <span v-if="sel.reason" class="sm t-2">{{ reasonLabel(sel.reason) }}</span></dd>
          <dt>{{ $t('العنصر') }}</dt><dd>{{ sel.target_label || '—' }} <span class="caption t-3">{{ sel.target_type }}</span></dd>
          <dt>IP</dt><dd class="mono ltr">{{ sel.ip || '—' }}</dd>
          <dt>{{ $t('مرجع الطلب') }}</dt><dd class="mono ltr caption">{{ sel.request_id || '—' }}</dd>
          <dt>{{ $t('الكود') }}</dt><dd class="mono ltr caption">{{ sel.action }}</dd>
        </dl>
        <div v-if="sel.before || sel.after" class="grid auto-2">
          <div v-if="sel.before" class="stack sm-gap"><span class="label">{{ $t('قبل') }}</span><pre class="json">{{ pretty(sel.before) }}</pre></div>
          <div v-if="sel.after" class="stack sm-gap"><span class="label">{{ $t('بعد') }}</span><pre class="json">{{ pretty(sel.after) }}</pre></div>
        </div>
      </div>
    </UiDrawer>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiButton, UiInput, UiSelect, UiTable, UiPagination, UiDrawer, UiStatus, UiAlert, UiError, fmtRel, fmtDate, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { can } from '../session';
import { useQueryState } from '../../shell/useQuery';
import { actionLabel, reasonLabel, ACTION_OPTIONS } from '../labels';
import { t } from '../../i18n';

const f = useQueryState({ q: '', action: '', result: '', offset: 0 });
const items = ref<any[]>([]); const total = ref(0); const loading = ref(true); const error = ref<any>(null); const sel = ref<any>(null);
const check = ref<any>(null); const verifying = ref(false);
const columns = computed(() => [{ key: 'at', label: t('الوقت'), width: '130px' }, { key: 'action', label: t('العملية') }, { key: 'actor_label', label: t('بواسطة') }, { key: 'target_label', label: t('العنصر') }]);
async function load() { error.value = null; try { const r = await api.get(`/api/v1/audit${qs({ ...f.value, limit: 50 })}`); items.value = r.items; total.value = r.total; } catch (e) { error.value = e; } finally { loading.value = false; } }
let tm: any; watch(f, () => { clearTimeout(tm); tm = setTimeout(load, 250); }, { deep: true });
async function verify() { verifying.value = true; try { check.value = await api.get('/api/v1/audit/verify'); } catch (e) { toast.error(errText(e)); } finally { verifying.value = false; } }
function exportCsv() { location.href = `/api/v1/audit/export${qs({ q: f.value.q, action: f.value.action, result: f.value.result })}`; }
const pretty = (v: any) => JSON.stringify(v, null, 2);
onMounted(load);
</script>
<style>
.json{margin:0;padding:12px;background:var(--tile-2);border:1px solid var(--line);border-radius:var(--r-2);font-family:var(--mono);font-size:12px;line-height:18px;direction:ltr;text-align:left;white-space:pre-wrap;word-break:break-word;max-height:360px;overflow:auto}
</style>
