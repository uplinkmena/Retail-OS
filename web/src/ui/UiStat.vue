<template>
  <component :is="to ? 'router-link' : 'div'" :to="to" class="ui-stat" :class="[tone, { linked: !!to, muted }]">
    <span v-if="corner" class="ui-stat-corner" :class="corner" aria-hidden="true"></span>
    <span class="ui-stat-label">{{ label }}</span>
    <UiSkeleton v-if="loading" :lines="1" height="34px" width="55%" />
    <div v-else class="ui-stat-value num"><span>{{ value ?? '—' }}</span><span v-if="unit" class="ui-stat-unit">{{ unit }}</span></div>
    <div v-if="!loading && hint" class="ui-stat-foot">{{ hint }}</div>
    <div v-if="!loading && bars.length > 1" class="ui-stat-bars" aria-hidden="true"><i v-for="(b, i) in bars" :key="i" :style="{ height: b + '%' }" :class="{ last: i === bars.length - 1 }"></i></div>
  </component>
</template>
<script setup lang="ts">
import { computed } from 'vue';
import UiSkeleton from './UiSkeleton.vue';
const props = withDefaults(defineProps<{ label: string; value?: string | number; unit?: string; hint?: string; loading?: boolean; icon?: string; tone?: 'primary' | 'success' | 'warning' | 'danger' | 'cyan' | 'neutral'; spark?: number[]; to?: string; muted?: boolean }>(), { tone: 'neutral' });
/* the square in the tile's corner carries state; neutral tiles have none */
const corner = computed(() => ({ success: 'ok', warning: 'warn', danger: 'bad' } as Record<string, string>)[props.tone] || '');
const bars = computed(() => { const s = props.spark || []; const m = Math.max(1, ...s); return s.map((v) => (v > 0 ? Math.max(12, Math.round((v / m) * 100)) : 4)); });
</script>
<style>
.ui-stat{position:relative;display:flex;flex-direction:column;gap:6px;padding:14px 16px 12px;background:var(--tile);border:1px solid var(--line);border-radius:var(--r-3);min-width:0;color:var(--ink);text-decoration:none!important;overflow:hidden}
.ui-stat.linked:hover{border-color:var(--brand)}
.ui-stat.muted .ui-stat-value{color:var(--ink-3)}
.ui-stat-corner{position:absolute;top:14px;inset-inline-end:14px;width:8px;height:8px;border-radius:50%}
.ui-stat-corner.ok{background:var(--ok)} .ui-stat-corner.warn{background:var(--warn)} .ui-stat-corner.bad{background:var(--bad)}
.ui-stat-label{font-size:var(--fs-caption);line-height:var(--lh-caption);color:var(--ink-2);padding-inline-end:18px}
.ui-stat-value{font-family:var(--display);font-weight:700;font-size:var(--fs-num);line-height:1.05;display:flex;align-items:baseline;gap:8px;margin-top:auto}
.ui-stat-unit{font-family:var(--font);font-size:15px;font-weight:400;color:var(--ink-3)}
.ui-stat-foot{font-size:var(--fs-caption);line-height:var(--lh-caption);color:var(--ink-3)}
.ui-stat-bars{display:flex;align-items:flex-end;gap:2px;height:18px;margin-top:2px}
.ui-stat-bars i{flex:1;background:var(--line-strong);display:block;min-height:2px}
.ui-stat-bars i.last{background:var(--brand)}
</style>
