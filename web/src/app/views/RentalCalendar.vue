<template>
  <div class="stack lg">
    <PageHeader :title="$t('جدول القطع')" :description="$t('كل قطعة وأيامها: برّه، محجوزة، أو بتتنضف.')">
      <template #actions>
        <div class="ec-month">
          <UiButton variant="ghost" icon="chevron" class="ec-prev" :aria-label="$t('قبل كده')" @click="from = addDays(from, -7)" />
          <strong class="sm">{{ dayText(from) }}</strong>
          <UiButton variant="ghost" icon="chevron" :aria-label="$t('بعد كده')" @click="from = addDays(from, 7)" />
        </div>
        <UiButton variant="ghost" @click="from = today">{{ $t('النهارده') }}</UiButton>
      </template>
    </PageHeader>

    <div class="row" style="gap:14px;flex-wrap:wrap">
      <span class="rc-key reserved">{{ $t('محجوزة') }}</span><span class="rc-key out">{{ $t('برّه') }}</span><span class="rc-key clean">{{ $t('تنضيف') }}</span><span class="rc-key late">{{ $t('متأخرة') }}</span>
      <span class="grow"></span>
      <UiInput v-model="q" icon="search" :placeholder="$t('دوّر على قطعة')" style="width:220px" :aria-label="$t('بحث')" />
    </div>

    <UiSkeleton v-if="!data" :lines="8" />
    <UiEmpty v-else-if="!rowsShown.length" icon="shirt" :title="$t('مفيش قطع')" />
    <div v-else class="rc-wrap">
      <table class="rc-grid">
        <thead><tr><th class="rc-name">{{ $t('القطعة') }}</th><th v-for="dd in days" :key="dd" :class="{ today: dd === today }"><span>{{ weekday(dd) }}</span><strong>{{ Number(dd.slice(8)) }}</strong></th></tr></thead>
        <tbody>
          <tr v-for="u in rowsShown" :key="u.id">
            <th class="rc-name"><span class="rc-who"><strong class="sm">{{ u.item }}</strong><span v-if="u.size" class="sm">{{ u.size }}</span><span class="caption t-3 mono ltr">{{ u.code }}</span><UiBadge v-if="u.status !== 'available'" tone="warning">{{ UNIT_STATUS()[u.status] }}</UiBadge></span></th>
            <td v-for="dd in days" :key="dd" :class="[cellOf(u.id, dd)?.cls, { today: dd === today }]">
              <router-link v-if="cellOf(u.id, dd)?.first" :to="`/rentals/${cellOf(u.id, dd)!.b.order_id}`" class="rc-tag" :title="`${cellOf(u.id, dd)!.b.code} — ${cellOf(u.id, dd)!.b.customer_label}`">{{ cellOf(u.id, dd)!.b.customer_label.split(' ')[0] }}</router-link>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiBadge, UiButton, UiEmpty, UiInput, UiSkeleton, storeDay, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { me } from '../session';
import { dateLocale } from '../../i18n';
import { UNIT_STATUS, addDays, dayText } from '../bookings';
import '../bookings.css';

/** Two weeks of every piece: out, booked, being cleaned, or late — so the shop sees at a glance what can go out. */
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
const today = computed(() => storeDay(tz.value));
const from = ref(addDays(storeDay(tz.value), -2)); const q = ref('');
const data = ref<any>(null);
const days = computed(() => Array.from({ length: 14 }, (_, i) => addDays(from.value, i)));
const weekday = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString(dateLocale(), { weekday: 'short', timeZone: 'UTC' });
const rowsShown = computed(() => {
  const n = q.value.trim().toLowerCase();
  return (data.value?.units || []).filter((u: any) => !n || `${u.item} ${u.size || ''} ${u.code}`.toLowerCase().includes(n));
});
/** what a piece is doing on a day: booked (before pickup), out, cleaning (after its return day), late (out past the return day) */
const cells = computed(() => {
  const m = new Map<string, any>();
  for (const b of data.value?.blocks || []) {
    let d = b.starts_on; let first = true;
    const end = b.status === 'out' && b.ends_on < today.value ? (today.value > b.blocked_until ? today.value : b.blocked_until) : b.blocked_until;
    while (d <= end) {
      const cls = d > b.ends_on ? (b.status === 'out' && d <= today.value ? 'late' : 'clean') : b.status === 'out' ? 'out' : 'reserved';
      const key = `${b.unit_id}|${d}`;
      if (!m.has(key) || cls === 'late' || cls === 'out') m.set(key, { b, cls, first: first || d === days.value[0] });
      first = false; d = addDays(d, 1);
    }
  }
  return m;
});
const cellOf = (unit: string, d: string) => cells.value.get(`${unit}|${d}`);
async function load() {
  data.value = null;
  try { data.value = await api.get(`/api/v1/rental/calendar${qs({ from: from.value, days: 14 })}`); } catch (e) { toast.error(errText(e)); data.value = { units: [], blocks: [] }; }
}
watch(from, load);
onMounted(load);
</script>
<style>
.rc-key{display:inline-flex;align-items:center;gap:6px;font-size:var(--fs-sm)}
.rc-key::before{content:'';width:14px;height:10px;border-radius:3px}
.rc-key.reserved::before,.rc-grid td.reserved{background:color-mix(in srgb,var(--brand) 22%,transparent)}
.rc-key.out::before,.rc-grid td.out{background:var(--brand)}
.rc-key.clean::before,.rc-grid td.clean{background:repeating-linear-gradient(45deg,var(--tile-2),var(--tile-2) 4px,var(--line) 4px,var(--line) 8px)}
.rc-key.late::before,.rc-grid td.late{background:var(--bad)}
.rc-wrap{overflow-x:auto;border:1px solid var(--line);border-radius:var(--r-3);background:var(--tile)}
.rc-grid{border-collapse:collapse;width:100%;min-width:900px}
.rc-grid th,.rc-grid td{border-bottom:1px solid var(--line);border-inline-start:1px solid var(--line);padding:0;height:40px;text-align:center;font-weight:400}
.rc-grid thead th{padding:6px 2px;background:var(--tile-2);font-size:11px;color:var(--ink-3);display:table-cell}
.rc-grid thead th span{display:block}
.rc-grid thead th strong{font-size:14px;color:var(--ink)}
.rc-grid thead th.today{background:var(--brand);color:var(--brand-ink)}
.rc-grid thead th.today strong{color:inherit}
.rc-grid td.today{box-shadow:inset 0 0 0 1px var(--brand)}
.rc-name{position:sticky;inset-inline-start:0;z-index:1;background:var(--tile);text-align:start!important;padding:6px 12px!important;min-width:220px;white-space:nowrap;border-inline-start:0!important}
.rc-who{display:flex;gap:8px;align-items:center}
.rc-tag{display:block;padding:0 4px;font-size:11px;color:#fff;text-decoration:none!important;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:60px}
.rc-grid td.reserved .rc-tag,.rc-grid td.clean .rc-tag{color:var(--ink)}
</style>
