<template>
  <div class="stack lg">
    <PageHeader :title="$t('الحجوزات')" :description="$t('كل حجوزات القاعة، والفلوس اللي على كل حجز.')">
      <template #actions>
        <UiButton icon="calendar" to="/events/calendar">{{ $t('التقويم') }}</UiButton>
        <UiButton v-if="can('events.book')" variant="primary" icon="plus" to="/events/new">{{ $t('حجز جديد') }}</UiButton>
      </template>
    </PageHeader>

    <div class="row between wrap" style="gap:12px">
      <UiTabs v-model="status" :tabs="tabs" />
      <UiInput v-model="q" icon="search" :placeholder="$t('اسم أو موبايل أو رقم حجز')" style="width:240px" :aria-label="$t('بحث')" />
    </div>

    <UiTable :columns="cols" :rows="items || []" :loading="!items" clickable @row-click="(r: any) => $router.push(`/events/${r.id}`)" :empty-title="$t('مفيش حجوزات هنا')"
      :empty-text="status === 'upcoming' && can('events.book') ? $t('اضغط «حجز جديد» أو اختار يوم من التقويم.') : ''">
      <template #cell-day="{ row }"><span class="stack" style="gap:0"><strong class="sm">{{ dayText(row.day) }}</strong><span class="caption t-3">{{ tm(row.starts_at) }} – {{ tm(row.ends_at) }}</span></span></template>
      <template #cell-who="{ row }"><span class="stack" style="gap:0"><strong class="sm">{{ row.title || row.kind_text }}</strong><span class="caption t-3">{{ row.customer_label }}<template v-if="row.phone"> · <span class="mono ltr">{{ row.phone }}</span></template></span></span></template>
      <template #cell-space="{ row }"><span class="ec-key" :style="{ '--c': row.color || '#5B8DEF' }">{{ row.space }}</span></template>
      <template #cell-guests="{ row }"><span class="num">{{ row.guests }}</span></template>
      <template #cell-total="{ row }"><span class="num">{{ fmtMoney(row.total, cur) }}</span></template>
      <template #cell-left="{ row }"><span class="num" :class="row.left > 0 && row.status !== 'cancelled' ? '' : 't-3'">{{ row.status === 'cancelled' || row.status === 'done' ? '—' : fmtMoney(row.left, cur) }}</span></template>
      <template #cell-status="{ row }"><span class="stack" style="gap:2px"><UiBadge :tone="EVENT_TONE[row.status]" dot>{{ EVENT_STATUS()[row.status] }}</UiBadge>
        <span v-if="row.status === 'hold' && row.hold_until" class="caption t-3">{{ $t('لحد {0}', [stamp(row.hold_until)]) }}</span></span></template>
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
import { EVENT_STATUS, EVENT_TONE, dayText, stampIn, timeIn } from '../bookings';
import '../bookings.css';

/** Every booking, by where it stands; the search finds a family by name, phone or code. */
const route = useRoute(); const router = useRouter();
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
const tm = (s: any) => timeIn(s, tz.value); const stamp = (s: any) => stampIn(s, tz.value);
const status = ref(String(route.query.status || 'upcoming')); const q = ref('');
const items = ref<any[] | null>(null);
const tabs = computed(() => [
  { key: 'upcoming', label: t('الجاية') }, { key: 'request', label: t('طلبات') }, { key: 'hold', label: t('مبدئي') }, { key: 'confirmed', label: t('مؤكد') },
  { key: 'done', label: t('اتقفلت') }, { key: 'cancelled', label: t('اتلغت') }, { key: 'all', label: t('الكل') },
]);
const cols = computed(() => [
  { key: 'day', label: t('اليوم'), width: '150px' }, { key: 'who', label: t('المناسبة') }, { key: 'space', label: t('القاعة'), width: '140px' }, { key: 'guests', label: t('ضيوف'), num: true, width: '80px' },
  { key: 'total', label: t('الإجمالي'), num: true, width: '120px' }, { key: 'left', label: t('الباقي'), num: true, width: '120px' }, { key: 'status', label: t('الحالة'), width: '150px' },
]);
let seq = 0; let timer: any = null;
async function load() {
  const my = ++seq;
  try { const r = await api.get(`/api/v1/events/bookings${qs({ status: status.value, q: q.value.trim() || undefined })}`); if (my === seq) items.value = r.items; }
  catch (e) { toast.error(errText(e)); if (my === seq) items.value = []; }
}
watch(status, (v) => { items.value = null; router.replace({ query: v === 'upcoming' ? {} : { status: v } }); load(); });
watch(q, () => { clearTimeout(timer); timer = setTimeout(load, 250); });
onMounted(load);
</script>
