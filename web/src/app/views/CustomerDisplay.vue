<template>
  <div class="cd">
    <header class="cd-head">
      <strong>{{ state?.store || me?.tenant.name }}</strong>
      <span v-if="state?.customer" class="cd-cust">{{ $t('أهلاً {0}', [state.customer]) }}</span>
    </header>

    <div v-if="!state?.lines?.length" class="cd-idle">
      <span class="cd-welcome">{{ $t('أهلاً بيك') }}</span>
      <span class="cd-sub">{{ $t('اتفضل، إحنا في الخدمة') }}</span>
    </div>

    <template v-else>
      <div class="cd-lines">
        <div v-for="(l, i) in state.lines" :key="i" class="cd-line">
          <span class="grow truncate">{{ l.name }}</span>
          <span class="cd-qty num">{{ fmtNum(l.qty, 3) }}<span v-if="l.unit" class="cd-unit"> {{ l.unit }}</span> × {{ fmtDec(l.unit_price) }}</span>
          <span class="cd-total num">{{ fmtDec(l.qty * l.unit_price) }}</span>
        </div>
      </div>
      <footer class="cd-foot">
        <span v-if="state.totals.discount_total" class="cd-saved">{{ $t('وفّرت {0}', [fmtMoney(state.totals.discount_total, state.currency)]) }}</span>
        <div class="cd-grand">
          <span>{{ $t('الإجمالي') }}</span>
          <strong class="num">{{ fmtDec(state.totals.total) }} <span class="cd-cur">{{ currencyLabel(state.currency) }}</span></strong>
        </div>
      </footer>
    </template>
  </div>
</template>
<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue';
import { fmtNum, fmtDec, fmtMoney, currencyLabel } from '../../ui';
import { me } from '../session';

/** The screen the customer sees: it only listens, and only to the till open in this same browser. */
const state = ref<any>(null);
let channel: BroadcastChannel | null = null;
onMounted(() => {
  try { channel = new BroadcastChannel('ros-pos'); channel.onmessage = (e) => (state.value = e.data); } catch { channel = null; }
});
onUnmounted(() => channel?.close());
</script>
<style>
.cd{min-height:100vh;display:flex;flex-direction:column;background:var(--ground);color:var(--ink);padding:24px 28px;gap:16px}
.cd-head{display:flex;align-items:baseline;gap:14px;font-size:26px;font-family:var(--display)}
.cd-cust{font-size:16px;color:var(--brand-text);font-family:var(--font)}
.cd-idle{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px}
.cd-welcome{font-size:56px;font-family:var(--display);color:var(--brand-text)}
.cd-sub{font-size:20px;color:var(--ink-3)}
.cd-lines{flex:1;overflow:auto;display:flex;flex-direction:column}
.cd-line{display:flex;align-items:center;gap:16px;padding:14px 0;border-bottom:1px solid var(--line);font-size:22px}
.cd-qty{font-size:17px;color:var(--ink-3);white-space:nowrap}
.cd-unit{font-size:14px}
.cd-total{width:140px;text-align:start;font-size:24px;font-weight:700}
.cd-foot{display:flex;flex-direction:column;gap:6px;padding-top:12px;border-top:2px solid var(--line-strong)}
.cd-saved{color:var(--ok);font-size:18px}
.cd-grand{display:flex;align-items:baseline;justify-content:space-between;font-size:26px}
.cd-grand strong{font-size:64px;font-family:var(--display);line-height:1}
.cd-cur{font-size:22px;font-family:var(--font);color:var(--ink-3)}
</style>
