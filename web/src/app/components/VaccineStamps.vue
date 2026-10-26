<template>
  <div class="vs" role="list" :aria-label="$t('كارنيه التطعيمات')">
    <p v-if="!stamps.length" class="vs-none">{{ empty || $t('لسه مفيش تطعيمات متسجلة') }}</p>
    <div v-for="(s, i) in stamps" :key="s.key" class="vs-stamp" :class="[`t-${s.state.tone}`, { tilt: i % 2 }]" role="listitem">
      <span class="vs-kind">{{ VAX_KIND()[s.kind] || '' }}</span>
      <strong class="vs-name">{{ s.name }}</strong>
      <span class="vs-row"><span>{{ $t('اتاخد') }}</span><span class="vs-d">{{ dayText(s.given_on) }}</span></span>
      <span class="vs-row"><span>{{ $t('الجاي') }}</span><span class="vs-d">{{ s.next_due_on ? dayText(s.next_due_on) : '—' }}</span></span>
      <span class="vs-state"><UiIcon :name="s.state.tone === 'bad' ? 'alert' : s.state.tone === 'warn' ? 'clock' : 'check'" :size="13" />{{ s.state.text }}</span>
      <span v-if="s.elsewhere" class="vs-else">{{ $t('في عيادة تانية') }}</span>
      <button v-if="removable && s.id" type="button" class="vs-x" :aria-label="$t('شيل {0}', [s.name])" @click="$emit('remove', s)"><UiIcon name="close" :size="12" /></button>
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed } from 'vue';
import { UiIcon } from '../../ui';
import { dayText } from '../bookings';
import { VAX_KIND, dueState } from '../vet';
/**
 * «الكارنيه»: each vaccine the pet has, as a stamp — the latest dose of each, when it was given and when the next
 * one is due. Overdue says «متأخر» in words; the colour only repeats it. The same stamps are in the owner's app.
 */
const props = defineProps<{ items: any[]; today: string; removable?: boolean; empty?: string }>();
defineEmits<{ (e: 'remove', s: any): void }>();
const stamps = computed(() => {
  const seen = new Map<string, any>();
  for (const v of props.items) { const k = v.type_id || v.name; if (!seen.has(k)) seen.set(k, v); }
  return [...seen.values()].map((v) => ({ ...v, key: v.id || v.type_id || v.name, state: dueState(v.next_due_on, props.today) }))
    .sort((a, b) => (a.state.days ?? 9999) - (b.state.days ?? 9999));
});
</script>
<style>
.vs{display:flex;gap:14px;flex-wrap:wrap;padding:4px 2px}
.vs-none{margin:0;color:var(--ink-3);font-size:var(--fs-sm)}
.vs-stamp{--st:var(--ok);position:relative;width:150px;display:flex;flex-direction:column;gap:3px;padding:12px 12px 10px;border-radius:var(--r-2);background:color-mix(in srgb,var(--st) 5%,var(--tile));
  border:1.5px dashed color-mix(in srgb,var(--st) 55%,var(--line));outline:3px solid color-mix(in srgb,var(--st) 7%,transparent);outline-offset:-7px;transform:rotate(-1.2deg)}
.vs-stamp.tilt{transform:rotate(1deg)}
.vs-stamp.t-warn{--st:var(--warn)}
.vs-stamp.t-bad{--st:var(--bad)}
.vs-stamp.t-none{--st:var(--ink-3)}
.vs-kind{font-size:11px;color:var(--ink-3)}
.vs-name{font-size:var(--fs-sm);line-height:1.35}
.vs-row{display:flex;justify-content:space-between;gap:6px;font-size:12px;color:var(--ink-2)}
.vs-d{font-variant-numeric:tabular-nums;color:var(--ink)}
.vs-state{display:inline-flex;align-items:center;gap:4px;margin-top:4px;font-size:12px;font-weight:600;color:var(--st)}
.vs-else{font-size:11px;color:var(--ink-3)}
.vs-x{position:absolute;inset-block-start:4px;inset-inline-start:4px;width:24px;height:24px;border:0;border-radius:50%;background:transparent;color:var(--ink-3);display:grid;place-items:center;cursor:pointer}
.vs-x:hover{background:var(--tile-2);color:var(--bad)}
@media (prefers-reduced-motion: reduce){.vs-stamp,.vs-stamp.tilt{transform:none}}
@media print{.vs-stamp{transform:none;break-inside:avoid}}
</style>
