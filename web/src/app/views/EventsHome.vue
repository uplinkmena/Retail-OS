<template>
  <div class="stack lg">
    <PageHeader :title="greeting" :description="me?.tenant.name">
      <template #actions>
        <UiButton v-if="can('events.book')" variant="primary" icon="plus" to="/events/new">{{ $t('حجز جديد') }}</UiButton>
        <UiButton icon="calendar" to="/events/calendar">{{ $t('التقويم') }}</UiButton>
      </template>
    </PageHeader>

    <div class="grid auto-4">
      <UiStat :label="$t('حجوزات الشهر')" :value="d?.totals.bookings" :hint="d ? $t('القاعات مشغولة {0}%', [d.totals.occupancy]) : ''" icon="calendar" :loading="!d" to="/events/calendar" />
      <UiStat :label="$t('قيمة الحجوزات المؤكدة')" :value="d ? fmtMoney(d.totals.value, cur) : undefined" icon="wallet" tone="success" :loading="!d" />
      <UiStat :label="$t('فلوس مدفوعة مقدّم')" :value="d ? fmtMoney(d.totals.held, cur) : undefined" :hint="$t('لسه ماتقفلتش')" icon="cash" :loading="!d" />
      <UiStat :label="$t('باقي على الناس')" :value="d ? fmtMoney(d.totals.left, cur) : undefined" icon="clock" :tone="d?.totals.left ? 'warning' : 'neutral'" :loading="!d" to="/events" />
    </div>

    <div class="eh-grid">
      <section class="panel">
        <div class="panel-head"><h2>{{ $t('المناسبات الجاية') }}</h2><UiButton size="sm" variant="ghost" to="/events">{{ $t('كل الحجوزات') }}</UiButton></div>
        <div class="panel-body flush">
          <UiSkeleton v-if="!d" :lines="4" style="padding:18px" />
          <p v-else-if="!d.next.length" class="nf-none">{{ $t('مفيش حجوزات جاية لسه') }}</p>
          <router-link v-for="b in d?.next || []" :key="b.id" :to="`/events/${b.id}`" class="eh-row">
            <span class="eh-date" :style="b.color ? { '--c': b.color } : {}"><strong class="num">{{ b.day.slice(8) }}</strong><span class="caption">{{ monthShort(b.day) }}</span></span>
            <span class="grow stack" style="gap:2px;min-width:0"><strong class="sm truncate">{{ b.title || eventKind(b.kind) }}</strong>
              <span class="caption t-3 truncate">{{ b.customer_label }} · {{ b.space }} · {{ tm(b.starts_at) }} · {{ $t('{0} ضيف', [b.guests]) }}</span></span>
            <span class="stack" style="gap:2px;align-items:flex-end"><UiBadge :tone="EVENT_TONE[b.status]" dot>{{ EVENT_STATUS()[b.status] }}</UiBadge>
              <span v-if="b.total - b.paid > 0" class="caption t-3 num">{{ $t('باقي {0}', [fmtMoney(b.total - b.paid, cur)]) }}</span></span>
          </router-link>
        </div>
      </section>

      <aside class="stack">
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('محتاج انتباهك') }}</h2></div>
          <div class="panel-body flush">
            <p v-if="d && !d.requests && !d.holds.length && !d.owes.length" class="nf-none">{{ $t('كله تمام') }}</p>
            <router-link v-if="d?.requests" to="/events?status=request" class="eh-row"><UiIcon name="message" :size="18" class="t-brand" /><span class="grow sm">{{ $t('{0} طلب حجز من التطبيق', [d.requests]) }}</span></router-link>
            <router-link v-for="h in d?.holds || []" :key="h.id" :to="`/events/${h.id}`" class="eh-row"><UiIcon name="clock" :size="18" class="t-bad" /><span class="grow sm">{{ $t('حجز {0} المبدئي هيخلص {1}', [h.customer_label, tm(h.hold_until)]) }}</span></router-link>
            <router-link v-for="o in d?.owes || []" :key="o.id" :to="`/events/${o.id}`" class="eh-row"><UiIcon name="wallet" :size="18" class="t-bad" /><span class="grow sm">{{ $t('{0} باقي عليه {1} — المناسبة {2}', [o.customer_label, fmtMoney(o.left, cur), dayText(o.day)]) }}</span></router-link>
          </div>
        </section>
      </aside>
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiBadge, UiButton, UiIcon, UiSkeleton, UiStat, fmtMoney, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, me } from '../session';
import { t, dateLocale } from '../../i18n';
import { EVENT_STATUS, EVENT_TONE, dayText, eventKind, timeIn } from '../bookings';
import '../nursery.css';
import '../bookings.css';

/** The hall's first screen: what is coming, what money is in, what needs a call. */
const d = ref<any>(null);
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
const tm = (s: any) => timeIn(s, tz.value);
const monthShort = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString(dateLocale(), { month: 'short', timeZone: 'UTC' });
const greeting = computed(() => {
  const h = Number(new Date().toLocaleString('en-US', { timeZone: tz.value, hour: 'numeric', hourCycle: 'h23' }));
  const parts = String(me.value?.user.name || '').trim().split(/\s+/);
  const name = parts[0]?.endsWith('.') && parts[1] ? `${parts[0]} ${parts[1]}` : parts[0] || '';
  return h < 12 ? t('صباح الخير يا {0}', [name]) : t('مساء الخير يا {0}', [name]);
});
onMounted(async () => { try { d.value = await api.get('/api/v1/events/home'); } catch (e) { toast.error(errText(e)); } });
</script>
<style>
.eh-grid{display:grid;grid-template-columns:minmax(0,1fr) 360px;gap:20px;align-items:start}
@media (max-width:1080px){.eh-grid{grid-template-columns:1fr}}
</style>
