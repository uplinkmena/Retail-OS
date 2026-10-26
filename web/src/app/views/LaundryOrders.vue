<template>
  <div class="stack lg">
    <PageHeader :title="$t('التذاكر')" :description="$t('كل الهدوم اللي عندنا: في الشغل، جاهزة، واتسلّمت.')">
      <template #actions><UiButton v-if="can('laundry.counter')" variant="primary" icon="plus" to="/laundry/new">{{ $t('استلام جديد') }}</UiButton></template>
    </PageHeader>
    <div class="row between wrap" style="gap:12px">
      <UiTabs v-model="status" :tabs="tabs" />
      <UiInput v-model="q" icon="search" :placeholder="$t('رقم أو تيكت أو موبايل أو رف')" style="width:260px" :aria-label="$t('بحث')" />
    </div>
    <UiTable :columns="cols" :rows="items || []" :loading="!items" clickable @row-click="(r: any) => $router.push(`/laundry/${r.id}`)" :empty-title="$t('مفيش تذاكر هنا')">
      <template #cell-who="{ row }"><span class="stack" style="gap:0"><strong class="sm">{{ row.customer_label }} <UiBadge v-if="row.express" tone="danger">{{ $t('مستعجل') }}</UiBadge></strong>
        <span class="caption t-3"><span class="mono ltr">{{ row.code }}</span><template v-if="row.phone"> · <span class="mono ltr">{{ row.phone }}</span></template></span></span></template>
      <template #cell-pieces="{ row }"><span class="num">{{ row.pieces || '—' }}</span></template>
      <template #cell-due="{ row }"><span class="sm" :class="row.late ? 't-bad' : ''">{{ row.status === 'delivered' ? stamp(row.delivered_at) : row.due_at ? stamp(row.due_at) : '—' }}</span></template>
      <template #cell-rack="{ row }"><span class="sm">{{ row.rack || '—' }}</span></template>
      <template #cell-left="{ row }"><span class="num" :class="row.left > 0 && row.status !== 'cancelled' && row.status !== 'delivered' ? '' : 't-3'">{{ row.status === 'delivered' || row.status === 'cancelled' ? '—' : fmtMoney(row.left, cur) }}</span></template>
      <template #cell-status="{ row }"><UiBadge :tone="row.late ? 'danger' : STATUS_TONE[row.status]" dot>{{ row.late ? $t('متأخرة') : STATUS()[row.status] }}</UiBadge></template>
    </UiTable>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiBadge, UiButton, UiInput, UiTable, UiTabs, fmtMoney, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { stampIn } from '../bookings';
import { STATUS, STATUS_TONE } from '../laundry';

/** Every ticket by where it stands; the search finds a ticket by its number, a piece's tag, a phone or a rack. */
const route = useRoute(); const router = useRouter();
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
const stamp = (s: any) => stampIn(s, tz.value);
const status = ref(String(route.query.status || 'open')); const q = ref(String(route.query.q || ''));
const items = ref<any[] | null>(null);
const tabs = computed(() => [
  { key: 'open', label: t('شغّالة') }, { key: 'received', label: t('في الشغل') }, { key: 'ready', label: t('جاهزة') }, { key: 'late', label: t('متأخرة') },
  { key: 'request', label: t('استلام من البيت') }, { key: 'delivered', label: t('اتسلّمت') }, { key: 'cancelled', label: t('اتلغت') }, { key: 'all', label: t('الكل') },
]);
const cols = computed(() => [
  { key: 'who', label: t('العميل') }, { key: 'pieces', label: t('قطع'), num: true, width: '70px' }, { key: 'due', label: t('الميعاد'), width: '200px' },
  { key: 'rack', label: t('الرف'), width: '80px' }, { key: 'left', label: t('الباقي'), num: true, width: '120px' }, { key: 'status', label: t('الحالة'), width: '130px' },
]);
let seqN = 0; let timer: any = null;
async function load() {
  const my = ++seqN;
  try { const r = await api.get(`/api/v1/laundry/orders${qs({ status: status.value, q: q.value.trim() || undefined })}`); if (my === seqN) items.value = r.items; }
  catch (e) { toast.error(errText(e)); if (my === seqN) items.value = []; }
}
watch(status, (v) => { items.value = null; router.replace({ query: v === 'open' ? {} : { status: v } }); load(); });
watch(q, () => { clearTimeout(timer); timer = setTimeout(load, 250); });
onMounted(load);
</script>
