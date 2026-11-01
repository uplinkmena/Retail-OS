<template>
  <component :is="to ? 'router-link' : 'div'" :to="to" class="ui-stat" :class="[tone, { linked: !!to, muted, runs: bars.length > 1 }]">
    <span v-if="corner" class="ui-stat-corner" :class="corner" aria-hidden="true"></span>
    <span class="ui-stat-label">{{ label }}</span>
    <UiSkeleton v-if="loading" :lines="1" height="30px" width="55%" />
    <div v-else class="ui-stat-value num">
      <span>{{ value ?? '—' }}</span><span v-if="unit" class="ui-stat-unit">{{ unit }}</span>
    </div>
    <div v-if="!loading && (hint || deltaView)" class="ui-stat-foot">
      <span v-if="deltaView" class="ui-stat-delta num" :class="deltaView.tone"><UiIcon :name="deltaView.icon" :size="12" />{{ deltaView.text }}<span class="sr-only"> {{ deltaLabel || $t('مقارنة بالفترة اللي قبلها') }}</span></span>
      <span v-if="hint" class="ui-stat-hint">{{ hint }}</span>
    </div>
    <div v-if="!loading && bars.length > 1" class="ui-stat-bars" aria-hidden="true"><i v-for="(b, i) in bars" :key="i" :style="{ height: b + '%' }" :class="{ last: i === bars.length - 1 }"></i></div>
  </component>
</template>
<script setup lang="ts">
import { computed } from 'vue';
import UiSkeleton from './UiSkeleton.vue';
import UiIcon from './UiIcon.vue';
/**
 * A number with its context: the value, what it is measured against (`hint`), how it moved (`delta`, in percent, against a
 * period of the same length — never against a day that is still open), and an optional run of recent days (`spark`).
 */
const props = withDefaults(defineProps<{ label: string; value?: string | number; unit?: string; hint?: string; loading?: boolean; icon?: string; tone?: 'primary' | 'success' | 'warning' | 'danger' | 'cyan' | 'neutral'; spark?: number[]; to?: string; muted?: boolean; delta?: number | null; deltaGood?: 'up' | 'down'; deltaLabel?: string }>(), { tone: 'neutral', deltaGood: 'up' });
/* the square in the tile's corner carries state; neutral tiles have none */
const corner = computed(() => ({ success: 'ok', warning: 'warn', danger: 'bad' } as Record<string, string>)[props.tone] || '');
const bars = computed(() => { const s = props.spark || []; const m = Math.max(1, ...s); return s.map((v) => (v > 0 ? Math.max(12, Math.round((v / m) * 100)) : 4)); });
const deltaView = computed(() => {
  const d = props.delta; if (d === null || d === undefined || !Number.isFinite(d)) return null;
  const r = Math.round(d); if (r === 0) return { text: '0%', icon: 'minus', tone: 'flat' };
  const good = props.deltaGood === 'up' ? r > 0 : r < 0;
  return { text: `${r > 0 ? '+' : '−'}${Math.abs(r).toLocaleString('en-US')}%`, icon: r > 0 ? 'arrow-up' : 'arrow-down', tone: good ? 'good' : 'bad' };
});
</script>
<style>
.ui-stat{position:relative;display:flex;flex-direction:column;gap:6px;padding:16px 18px 14px;background:var(--tile);border:1px solid var(--line);border-radius:var(--r-3);min-width:0;color:var(--ink);text-decoration:none!important;overflow:hidden;box-shadow:var(--shadow-1)}
.ui-stat.linked{transition:border-color var(--t-fast),box-shadow var(--t-fast)}
.ui-stat.linked:hover{border-color:var(--brand)}
.ui-stat.muted .ui-stat-value{color:var(--ink-3)}
.ui-stat-corner{position:absolute;top:16px;inset-inline-end:16px;width:8px;height:8px;border-radius:50%}
.ui-stat-corner.ok{background:var(--ok)} .ui-stat-corner.warn{background:var(--warn)} .ui-stat-corner.bad{background:var(--bad)}
.ui-stat-label{font-size:var(--fs-sm);line-height:var(--lh-sm);font-weight:500;color:var(--ink-2);padding-inline-end:18px}
.ui-stat-value{font-family:var(--display);font-weight:700;font-size:var(--fs-num);line-height:1.1;letter-spacing:-.01em;display:flex;align-items:baseline;gap:6px;margin-top:auto;padding-top:4px}
.ui-stat-unit{font-family:var(--font);font-size:14px;font-weight:500;color:var(--ink-3);letter-spacing:0}
.ui-stat-foot{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:var(--fs-caption);line-height:var(--lh-caption);color:var(--ink-3)}
.ui-stat-delta{display:inline-flex;align-items:center;gap:3px;padding:1px 7px 1px 6px;border-radius:var(--r-pill);font-weight:600;background:var(--tile-2);color:var(--ink-2)}
.ui-stat-delta.good{background:var(--ok-soft);color:var(--ok)} .ui-stat-delta.bad{background:var(--bad-soft);color:var(--bad)}
.ui-stat.runs .ui-stat-foot{padding-inline-end:96px}
.ui-stat-bars{position:absolute;inset-inline-end:16px;bottom:14px;display:flex;align-items:flex-end;gap:2px;height:30px;width:84px}
.ui-stat-bars i{flex:1;background:color-mix(in oklab,var(--ink-3) 36%,var(--tile));display:block;min-height:2px;border-radius:2px 2px 0 0}
.ui-stat-bars i.last{background:var(--brand)}
</style>
