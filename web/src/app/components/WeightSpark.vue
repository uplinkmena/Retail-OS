<template>
  <figure class="ws">
    <svg v-if="pts.length > 1" :viewBox="`0 0 ${W} ${H}`" role="img" :aria-label="label" preserveAspectRatio="none">
      <polyline :points="line" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke" />
      <circle v-for="(p, i) in pts" :key="i" :cx="p.x" :cy="p.y" :r="i === pts.length - 1 ? 3.5 : 2" :class="{ last: i === pts.length - 1 }" />
    </svg>
    <figcaption>
      <strong class="ws-now">{{ last != null ? `${kg(last)} ${$t('كجم')}` : '—' }}</strong>
      <span v-if="change" class="ws-ch" :class="change.cls">{{ change.text }}</span>
      <span v-else-if="pts.length < 2" class="caption t-3">{{ $t('الوزن بيترسم من وزنتين وأكتر') }}</span>
    </figcaption>
  </figure>
</template>
<script setup lang="ts">
import { computed } from 'vue';
import { t } from '../../i18n';
import { kg } from '../vet';
/** The pet's weight over its visits: one line, the last point marked, and the change since the visit before in words. */
const props = defineProps<{ items: { at: string; kg: number }[] }>();
const W = 220; const H = 56;
const vals = computed(() => props.items.map((x) => Number(x.kg)).filter((v) => !Number.isNaN(v)));
const last = computed(() => (vals.value.length ? vals.value[vals.value.length - 1] : null));
const pts = computed(() => {
  const v = vals.value; if (v.length < 2) return [];
  const lo = Math.min(...v); const hi = Math.max(...v); const span = hi - lo || 1;
  return v.map((x, i) => ({ x: 6 + (i * (W - 12)) / (v.length - 1), y: 6 + (H - 12) * (1 - (x - lo) / span) }));
});
const line = computed(() => pts.value.map((p) => `${p.x},${p.y}`).join(' '));
const change = computed(() => {
  const v = vals.value; if (v.length < 2) return null;
  const d = Math.round((v[v.length - 1] - v[v.length - 2]) * 100) / 100;
  if (!d) return { text: t('زي المرة اللي فاتت'), cls: '' };
  return d > 0 ? { text: t('زاد {0} كجم', [kg(d)]), cls: 'up' } : { text: t('نقص {0} كجم', [kg(-d)]), cls: 'down' };
});
const label = computed(() => t('الوزن في آخر {0} زيارات: {1} كجم', [vals.value.length, vals.value.map(kg).join('، ')]));
</script>
<style>
.ws{margin:0;display:flex;flex-direction:column;gap:6px;color:var(--brand)}
.ws svg{width:100%;height:56px;overflow:visible}
.ws circle{fill:var(--tile);stroke:currentColor;stroke-width:1.5}
.ws circle.last{fill:currentColor}
.ws figcaption{display:flex;align-items:baseline;gap:10px;color:var(--ink)}
.ws-now{font-size:var(--fs-h3);font-variant-numeric:tabular-nums}
.ws-ch{font-size:var(--fs-sm);color:var(--ink-2)}
.ws-ch.down{color:var(--warn)}
</style>
