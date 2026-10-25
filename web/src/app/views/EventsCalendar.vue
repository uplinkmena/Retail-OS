<template>
  <div class="stack lg">
    <PageHeader :title="$t('التقويم')" :description="$t('اضغط على يوم فاضي عشان تحجزه.')">
      <template #actions>
        <div class="ec-month">
          <UiButton variant="ghost" icon="chevron" class="ec-prev" :aria-label="$t('الشهر اللي فات')" @click="ym = shiftMonth(ym, -1)" />
          <strong class="sm">{{ monthName(ym) }}</strong>
          <UiButton variant="ghost" icon="chevron" :aria-label="$t('الشهر الجاي')" @click="ym = shiftMonth(ym, 1)" />
        </div>
        <UiButton v-if="can('events.book')" variant="primary" icon="plus" to="/events/new">{{ $t('حجز جديد') }}</UiButton>
      </template>
    </PageHeader>

    <div class="row" style="gap:14px">
      <span v-for="s in spaces" :key="s.id" class="ec-key" :style="{ '--c': s.color || '#5B8DEF' }">{{ s.name }}</span>
      <span class="grow"></span>
      <span class="ec-legend hold">{{ $t('مبدئي') }}</span><span class="ec-legend confirmed">{{ $t('مؤكد') }}</span><span class="ec-legend request">{{ $t('طلب') }}</span>
    </div>

    <UiSkeleton v-if="!items" :lines="8" />
    <div v-else class="ec-cal" role="grid" :aria-label="monthName(ym)">
      <div v-for="h in WEEK_HEAD()" :key="h" class="ec-head" role="columnheader">{{ h }}</div>
      <template v-for="(week, wi) in monthGrid(ym)" :key="wi">
        <div v-for="(dd, di) in week" :key="`${wi}-${di}`" class="ec-day" :class="{ empty: !dd, today: dd === today, past: dd && dd < today }" role="gridcell">
          <template v-if="dd">
            <button type="button" class="ec-num" :disabled="dd < today || !can('events.book')" :aria-label="$t('احجز يوم {0}', [dayText(dd)])" @click="$router.push(`/events/new?day=${dd}`)">{{ Number(dd.slice(8)) }}</button>
            <router-link v-for="b in byDay[dd] || []" :key="b.id" :to="`/events/${b.id}`" class="ec-chip" :class="b.status" :style="{ '--c': colorOf(b.space_id) }">
              <span class="truncate">{{ sessionName(b) }} · {{ b.customer_label }}</span>
            </router-link>
          </template>
        </div>
      </template>
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiButton, UiSkeleton, storeDay, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, me } from '../session';
import { WEEK_HEAD, dayText, monthGrid, monthName, shiftMonth } from '../bookings';
import '../bookings.css';

/** The month on one screen: which hall is taken which night, and an empty day is one tap from a booking. */
const route = useRoute(); const router = useRouter();
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
const today = computed(() => storeDay(tz.value));
const ym = ref(String(route.query.month || today.value.slice(0, 7)));
const items = ref<any[] | null>(null); const spaces = ref<any[]>([]);
const byDay = computed(() => { const m: Record<string, any[]> = {}; for (const b of items.value || []) (m[b.day] ||= []).push(b); return m; });
const colorOf = (id: string) => spaces.value.find((s) => s.id === id)?.color || '#5B8DEF';
const sessionName = (b: any) => { const s = spaces.value.find((x) => x.id === b.space_id); return s?.sessions?.find((x: any) => x.key === b.session_key)?.name?.replace('فترة ', '') || s?.name || ''; };
async function load() {
  items.value = null;
  try { items.value = (await api.get(`/api/v1/events/calendar?month=${ym.value}`)).items; } catch (e) { toast.error(errText(e)); items.value = []; }
}
watch(ym, (v) => { router.replace({ query: { month: v } }); load(); });
onMounted(async () => { try { spaces.value = (await api.get('/api/v1/events/setup')).spaces; } catch { /* colours can wait */ } load(); });
</script>
<style>
.ec-legend{font-size:12px;padding:2px 8px;border-radius:6px;border:1px solid var(--line-strong)}
.ec-legend.confirmed{background:var(--brand);color:var(--brand-ink);border-color:var(--brand)}
.ec-legend.hold{border-style:dashed}
.ec-legend.request{border-style:dotted;color:var(--ink-3)}
.ec-cal{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));border:1px solid var(--line);border-radius:var(--r-3);overflow:hidden;background:var(--tile)}
.ec-head{padding:8px;text-align:center;font-size:var(--fs-caption);color:var(--ink-3);background:var(--tile-2);border-bottom:1px solid var(--line)}
.ec-day{min-height:104px;padding:6px;border-inline-end:1px solid var(--line);border-bottom:1px solid var(--line);display:flex;flex-direction:column;gap:4px}
.ec-day:nth-child(7n){border-inline-end:0}
.ec-day.empty{background:var(--tile-2)}
.ec-day.past{opacity:.6}
.ec-day.today .ec-num{background:var(--brand);color:var(--brand-ink)}
.ec-num{align-self:flex-start;min-width:28px;height:28px;border-radius:50%;border:0;background:transparent;color:var(--ink);font-weight:600}
.ec-num:not(:disabled):hover{background:var(--tile-2)}
.ec-chip{--c:#5B8DEF;display:block;padding:3px 6px;border-radius:6px;font-size:11.5px;line-height:1.3;color:#fff;background:var(--c);text-decoration:none!important;min-width:0}
.ec-chip.hold{background:color-mix(in srgb,var(--c) 18%,var(--tile));color:var(--ink);border:1px dashed var(--c)}
.ec-chip.request{background:transparent;color:var(--ink-2);border:1px dotted var(--ink-3)}
.ec-chip.done{opacity:.7}
@media (max-width:760px){.ec-day{min-height:74px;padding:3px}.ec-chip span{font-size:10px}}
</style>
