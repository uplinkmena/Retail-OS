<template>
  <div class="stack lg">
    <PageHeader :title="$t('سجل الرسايل')" :description="$t('كل رسالة خرجت منك: راحت لمين، وفيها إيه، ووصلت ولا اتأخرت ولا فشلت وليه.')">
      <template #actions><UiButton to="/settings/whatsapp" variant="outline" icon="settings">{{ $t('إعدادات الواتساب') }}</UiButton></template>
    </PageHeader>

    <section class="panel">
      <UiTabs v-model="f.status" :tabs="statusTabs" />
      <div class="panel-body row wrap">
        <UiInput v-model="f.q" icon="search" :placeholder="$t('رقم، اسم، أو رقم فاتورة')" style="max-width:280px" @enter="apply" />
        <UiSelect v-model="f.event" :options="eventOptions" style="max-width:220px" />
        <UiButton icon="search" @click="apply">{{ $t('بحث') }}</UiButton>
      </div>
      <div class="panel-body flush">
        <UiTable :columns="columns" :rows="items" :loading="loading" row-key="id" clickable @row-click="(r: any) => (open = r)">
          <template #cell-to_label="{ row }">
            <span class="stack" style="gap:0;min-width:0">
              <strong class="sm truncate">{{ row.to_label || $t('رقم مباشر') }}</strong>
              <span class="caption t-3 mono ltr">{{ row.to_phone }}</span>
            </span>
          </template>
          <template #cell-event_ar="{ row }">
            <span class="stack" style="gap:0">
              <span class="sm">{{ evLabel(row) }}</span>
              <span v-if="row.doc_code" class="caption t-3 mono ltr">{{ row.doc_code }}</span>
            </span>
          </template>
          <template #cell-created_at="{ row }"><span class="sm">{{ fmtRel(row.created_at) }}</span></template>
          <template #cell-status="{ row }">
            <span class="stack" style="gap:2px">
              <UiBadge :tone="TONE[row.status] || 'neutral'" dot>{{ STATUS[row.status] || row.status }}</UiBadge>
              <span v-if="row.status === 'queued' && row.attempts" class="caption t-3">{{ $t('محاولة {0}', [row.attempts + 1]) }}</span>
            </span>
          </template>
          <template #empty><UiEmpty icon="send" :title="$t('مفيش رسايل')" :text="$t('أول ما تربط الرقم وتبيع لعميل ليه موبايل، الإيصال هيظهر هنا.')" /></template>
        </UiTable>
      </div>
      <div class="panel-foot">
        <span class="caption t-3">{{ $t('{0} رسالة', [total]) }}</span>
        <UiPagination :offset="offset" :limit="limit" :count="items.length" :total="total" @change="(o: number) => { offset = o; reload(); }" />
      </div>
    </section>

    <UiDrawer :open="!!open" :title="open ? evLabel(open) : ''" :subtitle="open?.to_phone" width="600px" @close="open = null">
      <div v-if="open" class="stack lg">
        <div class="row">
          <UiBadge :tone="TONE[open.status] || 'neutral'" dot>{{ STATUS[open.status] || open.status }}</UiBadge>
          <span class="caption t-3">{{ fmtDate(open.created_at, true) }}</span>
        </div>
        <UiAlert v-if="open.error_ar || open.error" :tone="open.status === 'failed' ? 'danger' : 'warning'" :title="open.error_ar || $t('آخر رد من UPLINKO WA')">
          <span v-if="open.error_ar" class="caption t-3">{{ open.error }}</span>
          <template v-else>{{ open.error }}</template>
        </UiAlert>
        <pre class="wa-preview">{{ open.body }}</pre>
        <dl class="kv">
          <dt>{{ $t('لمين') }}</dt><dd>{{ open.to_label || '—' }} <span class="mono ltr">{{ open.to_phone }}</span></dd>
          <template v-if="open.doc_code"><dt>{{ $t('على مستند') }}</dt><dd class="mono ltr">{{ open.doc_code }}</dd></template>
          <template v-if="open.created_label"><dt>{{ $t('بعتها') }}</dt><dd>{{ open.created_label }}</dd></template>
          <dt>{{ $t('المحاولات') }}</dt><dd class="num">{{ open.attempts }}</dd>
          <template v-if="open.status === 'queued'"><dt>{{ $t('هتتبعت') }}</dt><dd>{{ fmtDate(open.next_attempt_at, true) }}</dd></template>
          <template v-if="open.sent_at"><dt>{{ $t('اتبعتت') }}</dt><dd>{{ fmtDate(open.sent_at, true) }}</dd></template>
          <template v-if="open.delivered_at"><dt>{{ $t('وصلت') }}</dt><dd>{{ fmtDate(open.delivered_at, true) }}</dd></template>
          <template v-if="open.read_at"><dt>{{ $t('اتقرت') }}</dt><dd>{{ fmtDate(open.read_at, true) }}</dd></template>
        </dl>
      </div>
      <template v-if="open && canManage" #footer>
        <UiButton v-if="open.status === 'failed' || open.status === 'cancelled'" variant="primary" icon="refresh" :loading="busy" @click="retry">{{ $t('ابعتها تاني') }}</UiButton>
        <UiButton v-if="open.status === 'queued'" variant="danger" icon="close" :loading="busy" @click="cancel">{{ $t('الغي الإرسال') }}</UiButton>
      </template>
    </UiDrawer>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiAlert, UiBadge, UiButton, UiDrawer, UiEmpty, UiInput, UiPagination, UiSelect, UiTable, UiTabs, fmtDate, fmtRel, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { can } from '../session';
import { useQueryState } from '../../shell/useQuery';
import { L, t } from '../../i18n';

const STATUS: Record<string, string> = {
  queued: t('مستنية'), sending: t('بتتبعت'), sent: t('اتبعتت'), delivered: t('وصلت'), read: t('اتقرت'), failed: t('فشلت'), cancelled: t('اتلغت'),
};
const TONE: Record<string, any> = { queued: 'warning', sending: 'info', sent: 'primary', delivered: 'success', read: 'success', failed: 'danger', cancelled: 'neutral' };

const f = useQueryState({ status: '', event: '', q: '' });
const items = ref<any[]>([]); const total = ref(0); const loading = ref(true);
const limit = 50; const offset = ref(0);
const open = ref<any>(null); const busy = ref(false);
const events = ref<any[]>([]);

const canManage = computed(() => can('whatsapp.manage'));
const statusTabs = computed(() => [
  { key: '', label: t('الكل') }, { key: 'queued', label: t('مستنية') }, { key: 'sent', label: t('اتبعتت') },
  { key: 'delivered', label: t('وصلت') }, { key: 'failed', label: t('فشلت') },
]);
/** The log stores the event key; the label follows whichever language the screen is in. */
const evLabel = (row: any) => L({ ar: row.event_ar, en: row.event_en });
const eventOptions = computed(() => [{ value: '', label: t('كل الأنواع') }, ...events.value.map((e) => ({ value: e.key, label: L(e) }))]);
const columns = computed(() => [
  { key: 'to_label', label: t('لمين') },
  { key: 'event_ar', label: t('النوع'), width: '200px' },
  { key: 'created_at', label: t('امتى'), width: '130px' },
  { key: 'status', label: t('الحالة'), width: '130px' },
]);

async function reload() {
  loading.value = true;
  try {
    const r = await api.get('/api/v1/whatsapp/messages' + qs({ status: f.value.status, event: f.value.event, q: f.value.q, limit, offset: offset.value }));
    items.value = r.items; total.value = r.total;
  } catch (e) { toast.error(errText(e)); } finally { loading.value = false; }
}
function apply() { offset.value = 0; reload(); }
async function retry() {
  busy.value = true;
  try { await api.post(`/api/v1/whatsapp/messages/${open.value.id}/retry`); toast.success(t('رجعت للطابور')); open.value = null; await reload(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
async function cancel() {
  busy.value = true;
  try { await api.post(`/api/v1/whatsapp/messages/${open.value.id}/cancel`); toast.success(t('اتلغت')); open.value = null; await reload(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
watch(() => [f.value.status, f.value.event], () => { offset.value = 0; reload(); });
onMounted(async () => {
  await reload();
  try { events.value = (await api.get('/api/v1/whatsapp')).events; } catch { /* the filter simply stays on "all" */ }
});
</script>
