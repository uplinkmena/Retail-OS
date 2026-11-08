<template>
  <div class="stack lg">
    <PageHeader :title="$t('المحل النهارده')" :description="d ? dayText(d.today, true) : ''">
      <template #actions>
        <UiButton v-if="can('butcher.work')" variant="outline" icon="trash" @click="openWaste">{{ $t('الهالك') }}</UiButton>
        <UiButton v-if="can('butcher.work')" variant="outline" icon="layers" to="/butcher/breakdowns?new=1">{{ $t('تشفية جديدة') }}</UiButton>
        <UiButton v-if="can('butcher.price')" variant="primary" icon="tag" to="/butcher/prices">{{ $t('أسعار النهارده') }}</UiButton>
      </template>
    </PageHeader>

    <UiEmpty v-if="d && !d.products" icon="meat" :title="$t('ابدأ بقايمة القطعيات')" :text="$t('ضيف قطعيات اللحمة والفراخ والسمك الجاهزة بضغطة، وبعدين اكتب أسعار النهارده.')">
      <UiButton variant="primary" icon="plus" to="/butcher/setup">{{ $t('ابدأ بقايمة جاهزة') }}</UiButton>
    </UiEmpty>
    <UiAlert v-else-if="d && d.priced < d.products" tone="warning">
      {{ $t('فيه {0} صنف من غير سعر. اكتب أسعار النهارده قبل ما تبيع.', [d.products - d.priced]) }}
      <RouterLink v-if="can('butcher.price')" to="/butcher/prices">{{ $t('اكتب الأسعار') }}</RouterLink>
    </UiAlert>

    <dl class="vh-sum" :aria-busy="!d">
      <div><dt>{{ $t('فواتير النهارده') }}</dt><dd>{{ d ? d.counts.sales : '–' }}<span v-if="d?.counts.total" class="bh-dd2">{{ fmtMoney(d.counts.total, cur) }}</span></dd></div>
      <div><dt>{{ $t('اتباع بالكيلو') }}</dt><dd>{{ d ? fmtNum(d.counts.kg, 1) : '–' }}<span class="bh-dd2">{{ $t('كيلو') }}</span></dd></div>
      <div><dt>{{ $t('تشفيات النهارده') }}</dt><dd>{{ d ? d.counts.breakdowns : '–' }}</dd></div>
      <div><dt>{{ $t('أسعار اتغيّرت النهارده') }}</dt><dd :class="{ 't-warn': d && !d.counts.prices_changed && d.products }">{{ d ? d.counts.prices_changed : '–' }}</dd></div>
      <div><dt>{{ $t('الهالك النهارده') }}</dt><dd>{{ d ? fmtNum(d.counts.waste_kg, 1) : '–' }}<span class="bh-dd2">{{ d?.counts.waste_cost != null ? fmtMoney(d.counts.waste_cost, cur) : $t('كيلو') }}</span></dd></div>
    </dl>

    <div class="vh-grid">
      <div class="stack">
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('اللي اتباع النهارده') }}</h2></div>
          <div class="panel-body flush">
            <UiSkeleton v-if="!d" :lines="5" style="padding:18px" />
            <p v-else-if="!d.sold.length" class="nf-none">{{ $t('لسه مفيش بيع بالكيلو النهارده.') }}</p>
            <div v-else class="tr-scroll"><table class="tr-table">
              <thead><tr><th>{{ $t('الصنف') }}</th><th>{{ $t('القسم') }}</th><th class="n">{{ $t('الكيلو') }}</th><th class="n">{{ $t('القيمة') }}</th></tr></thead>
              <tbody><tr v-for="x in d.sold" :key="x.name"><td>{{ x.name }}</td><td class="t-2">{{ x.category || '—' }}</td><td class="n">{{ fmtNum(x.kg, 2) }}</td><td class="n">{{ fmtMoney(x.total, cur) }}</td></tr></tbody>
            </table></div>
          </div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('تشفيات النهارده') }}</h2><UiButton size="sm" variant="ghost" to="/butcher/breakdowns">{{ $t('الكل') }}</UiButton></div>
          <div class="panel-body flush">
            <p v-if="d && !d.breakdowns.length" class="nf-none">{{ $t('لما تقطّع ذبيحة أو فراخ، سجّلها من «تشفية جديدة» وكل قطعية هتنزل المخزن بتكلفتها.') }}</p>
            <ul class="tr-list">
              <li v-for="b in d?.breakdowns || []" :key="b.id" class="tr-row">
                <span class="tr-main"><strong class="sm">{{ b.source }}</strong><span class="caption t-3">{{ b.code }}، {{ $t('{0} كيلو دخل، {1} كيلو قطعيات', [fmtNum(b.weight, 1), fmtNum(b.cut_weight, 1)]) }}</span></span>
                <span class="tr-chip" :class="b.yield_pct >= 90 ? 'ok' : b.yield_pct >= 80 ? 'warn' : 'bad'">{{ $t('تصافي {0}٪', [fmtNum(b.yield_pct, 1)]) }}</span>
                <span v-if="b.cost_kg != null" class="caption t-2 tr-num">{{ $t('الكيلو قايم بـ {0}', [fmtMoney(b.cost_kg, cur)]) }}</span>
              </li>
            </ul>
          </div>
        </section>
      </div>
      <aside class="stack">
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('أسعار النهارده') }}</h2><UiButton size="sm" variant="ghost" icon="external" to="/butcher/board">{{ $t('على الشاشة') }}</UiButton></div>
          <div class="panel-body flush">
            <p v-if="d && !d.prices.length" class="nf-none">{{ $t('مفيش أصناف بالكيلو لسه.') }}</p>
            <div v-for="p in (d?.prices || []).slice(0, 12)" :key="p.variant_id" class="nf-row">
              <span class="grow sm">{{ p.name }}</span>
              <span class="tr-num" :class="p.price ? '' : 't-bad'"><b>{{ p.price ? fmtNum(p.price, 2) : $t('من غير سعر') }}</b></span>
            </div>
          </div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('قربت تخلص') }}</h2></div>
          <div class="panel-body flush">
            <p v-if="d && !d.low.length" class="nf-none">{{ $t('كل القطعيات فيها أكتر من 3 كيلو.') }}</p>
            <div v-for="x in d?.low || []" :key="x.variant_id" class="nf-row"><span class="grow sm">{{ x.name }}</span><span class="caption" :class="x.on_hand > 0 ? 't-warn' : 't-bad'">{{ x.on_hand > 0 ? $t('فاضل {0} كيلو', [fmtNum(x.on_hand, 2)]) : $t('خلصان') }}</span></div>
          </div>
        </section>
      </aside>
    </div>

    <UiModal :open="wasteOpen" :title="$t('هالك آخر اليوم')" size="lg" @close="wasteOpen = false">
      <div class="stack">
        <p class="sm t-2" style="margin:0">{{ $t('اكتب وزن اللي هيترمي أو مش هيتباع من كل صنف. هيتخصم من المخزن بتكلفته ويظهر في تقرير الهالك.') }}</p>
        <UiSkeleton v-if="!wasteItems" :lines="4" />
        <p v-else-if="!wasteItems.length" class="nf-none">{{ $t('مفيش أصناف بالكيلو في المخزن دلوقتي.') }}</p>
        <div v-else class="tr-scroll"><table class="tr-table">
          <thead><tr><th>{{ $t('الصنف') }}</th><th class="n">{{ $t('في المخزن') }}</th><th class="n">{{ $t('الهالك بالكيلو') }}</th></tr></thead>
          <tbody><tr v-for="w in wasteItems" :key="w.variant_id"><td>{{ w.name }}</td><td class="n">{{ fmtNum(w.on_hand, 2) }}</td>
            <td class="n"><UiInput v-model="w.qty" class="tr-input-num" inputmode="decimal" :aria-label="$t('هالك {0}', [w.name])" placeholder="0" /></td></tr></tbody>
        </table></div>
        <UiField :label="$t('السبب (اختياري)')"><UiInput v-model="wasteReason" :placeholder="$t('هالك آخر اليوم')" /></UiField>
      </div>
      <template #footer><UiButton variant="primary" icon="check" :loading="busy" :disabled="!wasteLines.length" @click="saveWaste">{{ $t('سجّل الهالك') }}</UiButton></template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiAlert, UiButton, UiEmpty, UiField, UiInput, UiModal, UiSkeleton, fmtMoney, fmtNum, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { dayText } from '../bookings';
import '../nursery.css';
import '../day.css';
import '../trades.css';

/** The butcher's day: what sold by the kilo, the carcasses cut, today's prices, what is running low, tonight's waste. */
const d = ref<any>(null);
const cur = computed(() => me.value?.tenant.currency || 'EGP');
async function load() { try { d.value = await api.get('/api/v1/butchery/today'); } catch (e) { if (!d.value) toast.error(errText(e)); } }
let poll: any = null;
onMounted(() => { load(); poll = setInterval(load, 60000); });
onBeforeUnmount(() => clearInterval(poll));

const wasteOpen = ref(false); const wasteItems = ref<any[] | null>(null); const wasteReason = ref(''); const busy = ref(false);
const wasteLines = computed(() => (wasteItems.value || []).map((w) => ({ variant_id: w.variant_id, qty: Number(String(w.qty || '').replace(',', '.')) })).filter((w) => w.qty > 0));
async function openWaste() {
  wasteOpen.value = true; wasteItems.value = null; wasteReason.value = '';
  try { wasteItems.value = (await api.get('/api/v1/butchery/waste')).items.map((x: any) => ({ ...x, qty: '' })); } catch (e) { toast.error(errText(e)); wasteItems.value = []; }
}
async function saveWaste() {
  busy.value = true;
  try { await api.post('/api/v1/butchery/waste', { items: wasteLines.value, reason: wasteReason.value || null }); toast.success(t('الهالك اتسجل')); wasteOpen.value = false; await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
</script>
<style>
.bh-dd2{display:block;font-size:var(--fs-sm);font-weight:400;color:var(--ink-2)}
</style>
