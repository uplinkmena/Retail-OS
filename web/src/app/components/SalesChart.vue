<template>
  <div ref="host" class="sc">
    <svg v-if="W > 0" :width="W" :height="H" :viewBox="`0 0 ${W} ${H}`" class="sc-svg" role="img" :aria-label="summary">
      <g class="sc-grid" aria-hidden="true">
        <template v-for="g in grid" :key="g.y">
          <line :x1="padL" :x2="W - padR" :y1="g.y" :y2="g.y" />
          <text :x="padL - 8" :y="g.y + 4" text-anchor="end">{{ g.label }}</text>
        </template>
      </g>
      <g>
        <rect v-for="b in bars" :key="b.day" :x="b.x" :y="b.y" :width="bw" :height="b.h" rx="3" class="sc-bar" :class="{ today: b.today, zero: !b.v }" tabindex="0" :aria-label="b.aria"><title>{{ b.aria }}</title></rect>
      </g>
      <g class="sc-x" aria-hidden="true">
        <template v-for="b in bars" :key="b.day">
          <text v-if="b.label" :x="b.cx" :y="H - 20" text-anchor="middle" class="sc-wd">{{ b.wd }}</text>
          <text v-if="b.label" :x="b.cx" :y="H - 6" text-anchor="middle" class="sc-dn" :class="{ today: b.today }">{{ b.dn }}</text>
        </template>
      </g>
    </svg>
    <!-- the same numbers for a screen reader, and for anyone who wants them exact -->
    <table class="sr-only"><caption>{{ summary }}</caption>
      <thead><tr><th>{{ $t('اليوم') }}</th><th>{{ $t('المبيعات') }}</th><th>{{ $t('الفواتير') }}</th></tr></thead>
      <tbody><tr v-for="d in days" :key="d.day"><td>{{ dayName(d.day) }}</td><td>{{ fmtMoney(d.revenue, currency) }}</td><td>{{ d.invoices }}</td></tr></tbody>
    </table>
  </div>
</template>
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { fmtMoney } from '../../ui';
import { t } from '../../i18n';
import { locale } from '../../i18n';

/**
 * Sales by day, as bars: one bar a day, today (still open) in the brand colour and the full days quiet beside it, so the eye
 * lands on «النهارده» and compares it with the days before. Drawn at the width it is given (never scaled), so text stays text.
 * Every bar can be focused and reads out its day, its money and its invoices.
 */
const p = defineProps<{ days: { day: string; revenue: number; invoices: number }[]; currency: string; today: string }>();
const host = ref<HTMLElement | null>(null); const W = ref(0);
const H = 188; const padL = 46; const padR = 6; const padT = 10; const padB = 38;
let ro: ResizeObserver | null = null;
onMounted(() => { const measure = () => { W.value = Math.floor(host.value?.clientWidth || 0); }; measure(); if (typeof ResizeObserver !== 'undefined' && host.value) { ro = new ResizeObserver(measure); ro.observe(host.value); } });
onBeforeUnmount(() => ro?.disconnect());

const compact = (n: number) => (n >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${+(n / 1e3).toFixed(n >= 1e4 ? 0 : 1)}k` : String(Math.round(n)));
/** The top of the scale: the next round number above the tallest bar, so the grid says 0 · 500 · 1k, not 0 · 437 · 874. */
const top = computed(() => {
  const m = Math.max(0, ...p.days.map((d) => d.revenue)); if (m <= 0) return 100;
  const pow = Math.pow(10, Math.floor(Math.log10(m))); const f = m / pow;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * pow;
});
const innerW = computed(() => Math.max(10, W.value - padL - padR)); const innerH = H - padT - padB;
const slot = computed(() => innerW.value / Math.max(1, p.days.length)); const bw = computed(() => Math.max(6, Math.min(34, slot.value * 0.58)));
const grid = computed(() => [0, 0.5, 1].map((f) => ({ y: padT + innerH - f * innerH, label: compact(top.value * f) })));
const wdFmt = computed(() => new Intl.DateTimeFormat(locale.value === 'ar' ? 'ar' : 'en', { weekday: 'narrow', timeZone: 'UTC' }));
const longFmt = computed(() => new Intl.DateTimeFormat(locale.value === 'ar' ? 'ar-EG' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }));
const at = (day: string) => new Date(`${day}T12:00:00Z`);
const dayName = (day: string) => longFmt.value.format(at(day));
/** Every bar is labelled when there is room for it; on a phone, every second one, and always today. */
const every = computed(() => (slot.value >= 26 ? 1 : 2));
const bars = computed(() => p.days.map((d, i) => {
  const h = d.revenue > 0 ? Math.max(3, (d.revenue / top.value) * innerH) : 2;
  const x = padL + i * slot.value + (slot.value - bw.value) / 2;
  const isToday = d.day === p.today;
  return { day: d.day, v: d.revenue, x, cx: x + bw.value / 2, y: padT + innerH - h, h, today: isToday, wd: wdFmt.value.format(at(d.day)), dn: at(d.day).getUTCDate(),
    label: isToday || (p.days.length - 1 - i) % every.value === 0,
    aria: `${dayName(d.day)}${isToday ? ` (${t('لسه شغال')})` : ''} — ${fmtMoney(d.revenue, p.currency)} · ${t('{0} فاتورة', [d.invoices])}` };
}));
const summary = computed(() => {
  const full = p.days.filter((d) => d.day !== p.today); const total = full.reduce((n, d) => n + d.revenue, 0); const best = [...full].sort((a, b) => b.revenue - a.revenue)[0];
  return best && best.revenue > 0 ? t('مبيعات {0} يوم: {1}. أعلى يوم {2} بـ {3}.', [full.length, fmtMoney(total, p.currency), dayName(best.day), fmtMoney(best.revenue, p.currency)]) : t('لسه مفيش مبيعات في الأيام اللي فاتت.');
});
</script>
<style>
.sc{position:relative;width:100%;direction:ltr}
.sc-svg{display:block;max-width:100%;overflow:visible;font-family:var(--font)}
.sc-grid line{stroke:var(--line);stroke-width:1}
.sc-grid line:first-child{stroke:var(--line-strong)}
.sc-grid text{fill:var(--ink-3);font-size:11px;font-variant-numeric:tabular-nums}
.sc-bar{fill:color-mix(in oklab,var(--ink-3) 36%,var(--tile));transition:fill var(--t-fast)}
.sc-bar:hover{fill:color-mix(in oklab,var(--ink-3) 62%,var(--tile))}
.sc-bar.today{fill:var(--brand)}
.sc-bar.zero{fill:var(--line-strong)}
.sc-bar:focus-visible{outline:2px solid var(--brand-text);outline-offset:2px}
.sc-wd{fill:var(--ink-3);font-size:11px}
.sc-dn{fill:var(--ink-2);font-size:12px;font-weight:600;font-variant-numeric:tabular-nums}
.sc-dn.today{fill:var(--brand-text)}
@media (prefers-reduced-motion:reduce){.sc-bar{transition:none}}
</style>
