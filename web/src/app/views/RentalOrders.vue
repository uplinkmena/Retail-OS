<template>
  <div class="stack lg">
    <PageHeader :title="stay ? $t('حجوزات الوحدات') : $t('حجوزات التأجير')" :description="stay ? $t('كل حجز بالليلة، والفلوس والتأمين عليه. الدخول والخروج من شاشة «الوحدات النهارده».') : $t('كل قطعة طالعة أو راجعة، والفلوس والتأمين على كل حجز.')">
      <template #actions>
        <UiButton icon="calendar" :to="stay ? '/stays/calendar' : '/rentals/calendar'">{{ stay ? $t('تقويم الوحدات') : $t('جدول القطع') }}</UiButton>
        <UiButton v-if="can('rental.book') && !stay" variant="primary" icon="plus" to="/rentals/new">{{ $t('حجز جديد') }}</UiButton>
      </template>
    </PageHeader>

    <div class="row between wrap" style="gap:12px">
      <UiTabs v-model="status" :tabs="tabs" />
      <UiInput v-model="q" icon="search" :placeholder="stay ? $t('اسم أو موبايل أو وحدة') : $t('اسم أو موبايل أو قطعة')" style="width:240px" :aria-label="$t('بحث')" />
    </div>

    <UiTable :columns="cols" :rows="items || []" :loading="!items" clickable @row-click="(r: any) => $router.push(`/rentals/${r.id}`)" :empty-title="$t('مفيش حجوزات هنا')">
      <template #cell-who="{ row }"><span class="stack" style="gap:0"><strong class="sm">{{ row.customer_label }}</strong><span class="caption t-3"><span class="mono ltr">{{ row.code }}</span><template v-if="row.phone"> · <span class="mono ltr">{{ row.phone }}</span></template></span></span></template>
      <template #cell-items="{ row }"><span class="sm">{{ row.items }}</span></template>
      <template #cell-days="{ row }"><span class="stack" style="gap:0"><span class="sm">{{ dayText(row.starts_on) }}</span><span class="caption" :class="row.late ? 't-bad' : 't-3'">{{ $t('لحد {0}', [dayText(row.ends_on)]) }}</span></span></template>
      <template #cell-total="{ row }"><span class="num">{{ fmtMoney(row.total, cur) }}</span></template>
      <template #cell-security="{ row }"><span class="num" :class="row.security > 0 ? '' : 't-3'">{{ row.security > 0 ? fmtMoney(row.security, cur) : '—' }}</span></template>
      <template #cell-status="{ row }"><UiBadge :tone="row.late ? 'danger' : RENTAL_TONE[row.status]" dot>{{ row.late ? $t('متأخر') : RENTAL_STATUS()[row.status] }}</UiBadge></template>
    </UiTable>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiBadge, UiButton, UiInput, UiTable, UiTabs, fmtMoney, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { can, hasModule, me } from '../session';
import { t } from '../../i18n';
import { RENTAL_STATUS, RENTAL_TONE, dayText } from '../bookings';

/** a furnished-stays business: units and nights, not pieces and days */
const stay = hasModule('stays');

/** Every rental by where it stands; the search also finds a piece by its name or code. */
const route = useRoute(); const router = useRouter();
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const status = ref(String(route.query.status || 'open')); const q = ref('');
const items = ref<any[] | null>(null);
const tabs = computed(() => [
  { key: 'open', label: t('شغّالة') }, { key: 'request', label: t('طلبات') }, { key: 'reserved', label: t('محجوزة') }, { key: 'out', label: t('برّه') },
  { key: 'late', label: t('متأخرة') }, { key: 'returned', label: t('رجعت') }, { key: 'cancelled', label: t('اتلغت') }, { key: 'all', label: t('الكل') },
]);
const cols = computed(() => [
  { key: 'who', label: t('العميل') }, { key: 'items', label: stay ? t('الوحدات') : t('القطع') }, { key: 'days', label: stay ? t('الليالي') : t('الأيام'), width: '150px' },
  { key: 'total', label: t('الإيجار'), num: true, width: '120px' }, { key: 'security', label: t('التأمين'), num: true, width: '120px' }, { key: 'status', label: t('الحالة'), width: '120px' },
]);
let seq = 0; let timer: any = null;
async function load() {
  const my = ++seq;
  try { const r = await api.get(`/api/v1/rental/orders${qs({ status: status.value, q: q.value.trim() || undefined })}`); if (my === seq) items.value = r.items; }
  catch (e) { toast.error(errText(e)); if (my === seq) items.value = []; }
}
watch(status, (v) => { items.value = null; router.replace({ query: v === 'open' ? {} : { status: v } }); load(); });
watch(q, () => { clearTimeout(timer); timer = setTimeout(load, 250); });
onMounted(load);
</script>
