<template>
  <main class="ct-page">
    <div class="ct-bar no-print">
      <strong>{{ $t('كشوف التوريد — {0}', [dayText(day, true)]) }}</strong>
      <span class="grow"></span>
      <UiButton variant="ghost" icon="close" :to="`/supply?day=${day}`">{{ $t('رجوع') }}</UiButton>
      <UiButton variant="primary" icon="printer" :disabled="!d" @click="print">{{ $t('اطبع') }}</UiButton>
    </div>
    <p v-if="error" class="ct-sheet">{{ error }}</p>
    <article v-for="g in groups" :key="g.route" class="ct-sheet sp-sheet">
      <header class="ct-head"><div><h1>{{ me?.tenant.name }}</h1><p>{{ $t('كشف توريد — {0}', [g.route]) }}</p></div><div class="ct-code"><strong>{{ dayText(day, true) }}</strong><span>{{ $t('{0} مكان', [g.runs.length]) }}</span></div></header>
      <section v-for="r in g.runs" :key="r.id" class="sp-run">
        <div class="sp-who"><strong>{{ r.customer }}</strong><span>{{ [r.deliver_at, r.address, r.phone].filter(Boolean).join(' · ') }}</span></div>
        <table class="ct-lines">
          <thead><tr><th>{{ $t('الصنف') }}</th><th class="n">{{ $t('العدد') }}</th><th class="n">{{ $t('السعر') }}</th><th class="n">{{ $t('المبلغ') }}</th><th class="n">{{ $t('رجع') }}</th></tr></thead>
          <tbody><tr v-for="l in r.lines" :key="l.variant_id"><td>{{ l.name }}</td><td class="n">{{ fmtNum(l.qty, 2) }}</td><td class="n">{{ fmtDec(l.unit_price) }}</td><td class="n">{{ fmtDec(l.amount) }}</td><td class="n sp-box"></td></tr></tbody>
          <tfoot><tr class="big"><td colspan="3">{{ $t('الإجمالي') }}</td><td class="n">{{ fmtMoney(r.total, cur) }}</td><td></td></tr></tfoot>
        </table>
        <div class="sp-sign"><span>{{ $t('استلمت — الاسم والتوقيع') }}</span><i></i></div>
      </section>
    </article>
  </main>
</template>
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { UiButton, fmtDec, fmtMoney, fmtNum, storeDay } from '../../ui';
import { api, errText } from '../../api';
import { printIfCopy, printPage } from '../printing';
import { me } from '../session';
import { t } from '../../i18n';
import { dayText } from '../bookings';
import '../contract.css';

/** The driver's paper: one sheet per route, each place with its quantities, a box for what came back, a signature. */
const route = useRoute();
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const day = ref(String(route.query.day || storeDay(me.value?.tenant.timezone || 'Africa/Cairo')));
const d = ref<any>(null); const error = ref('');
const groups = computed(() => {
  const m = new Map<string, any>();
  for (const r of (d.value?.runs || []).filter((x: any) => x.status !== 'skipped')) { const k = r.route || t('بدون خط'); const g = m.get(k) || { route: k, runs: [] }; g.runs.push(r); m.set(k, g); }
  return [...m.values()];
});
function print() { void printPage('a4'); }
onMounted(async () => { try { d.value = await api.get(`/api/v1/supply/day?day=${day.value}`); } catch (e) { error.value = errText(e); } printIfCopy('a4', { failed: error.value || null }); });
</script>
<style>
.sp-sheet{min-height:0;page-break-after:always}
.sp-run{border:1px solid #ccc;border-radius:6px;padding:8px 10px;margin-bottom:12px;page-break-inside:avoid}
.sp-who{display:flex;justify-content:space-between;gap:10px;margin-bottom:4px}
.sp-who span{color:#555;font-size:12px}
.sp-box{min-width:50px;border-inline-start:1px dashed #999}
.sp-sign{display:flex;gap:10px;align-items:flex-end;margin-top:6px;font-size:12px}
.sp-sign i{flex:1;border-bottom:1px solid #111;height:16px}
</style>
