<template>
  <div class="stack lg">
    <PageHeader :title="$t('التحليلات')" :description="$t('أرقامك من الفواتير نفسها — مفيش رقم محفوظ في مكان تاني يقدر يختلف معاها.')">
      <template #actions>
        <UiSelect v-if="branches.length > 1" v-model="f.branch_id" :options="branchOptions" :aria-label="$t('الفرع')" style="max-width:190px" />
        <UiSelect v-model="preset" :options="presets" :aria-label="$t('الفترة')" style="max-width:170px" @update:model-value="applyPreset" />
      </template>
    </PageHeader>

    <div class="row wrap">
      <UiInput v-model="f.from" type="date" :aria-label="$t('من تاريخ')" style="max-width:165px" />
      <UiInput v-model="f.to" type="date" :aria-label="$t('إلى تاريخ')" style="max-width:165px" />
      <UiButton icon="search" :loading="loading" @click="reload">{{ $t('عرض') }}</UiButton>
    </div>

    <UiSkeleton v-if="loading && !d" :lines="8" />
    <template v-else-if="d">
      <div class="grid auto-4">
        <UiStat :label="$t('المبيعات')" :value="fmtMoney(d.totals.revenue, currency)" icon="cash" tone="primary" :hint="delta('revenue')" />
        <UiStat :label="$t('عدد الفواتير')" :value="fmtNum(d.totals.invoices)" icon="receipt" :hint="delta('invoices')" />
        <UiStat :label="$t('متوسط الفاتورة')" :value="fmtMoney(d.totals.basket, currency)" icon="percent" :hint="delta('basket')" />
        <UiStat v-if="d.can_see_profit" :label="$t('الربح')" :value="fmtMoney(d.totals.profit, currency)" icon="star"
                :tone="Number(d.totals.profit) > 0 ? 'success' : 'danger'" :hint="$t('هامش {0}%', [d.totals.margin])" />
        <UiStat v-else :label="$t('المرتجعات')" :value="fmtMoney(d.totals.returns, currency)" icon="refresh" :tone="Number(d.totals.returns) > 0 ? 'warning' : 'neutral'" />
      </div>

      <section class="panel">
        <div class="panel-head"><h2>{{ $t('على مدار المدة') }}</h2></div>
        <div class="panel-body">
          <div class="chart" role="img" :aria-label="$t('مبيعات كل يوم')">
            <div v-for="p in d.series" :key="p.day" class="bar" :title="`${p.day} · ${fmtMoney(p.revenue, currency)}`">
              <span class="fill" :style="{ height: barHeight(p.revenue) }"></span>
            </div>
          </div>
          <div class="row between caption t-3">
            <span>{{ d.series[0]?.day }}</span>
            <span>{{ $t('الأعلى: {0}', [fmtMoney(peak, currency)]) }}</span>
            <span>{{ d.series[d.series.length - 1]?.day }}</span>
          </div>
        </div>
      </section>

      <div class="grid auto-2">
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('الأكتر مبيعًا') }}</h2></div>
          <div class="panel-body flush">
            <UiEmpty v-if="!d.top_items.length" icon="box" :title="$t('مفيش مبيعات في المدة دي')" />
            <div v-for="i in d.top_items" :key="i.variant_id" class="p-row">
              <span class="grow sm truncate">{{ i.name }}</span>
              <span class="caption t-3 num">{{ fmtNum(i.qty, 2) }}</span>
              <span class="num sm">{{ fmtMoney(i.revenue, currency) }}</span>
            </div>
          </div>
        </section>

        <section class="panel">
          <div class="panel-head"><h2>{{ $t('ساعات الزحمة') }}</h2></div>
          <div class="panel-body">
            <UiEmpty v-if="!d.by_hour.length" icon="clock" :title="$t('مفيش بيانات')" />
            <div v-else class="chart small">
              <div v-for="h in hours" :key="h.hour" class="bar" :title="`${h.hour}:00 · ${fmtNum(h.invoices)} ${$t('فاتورة')}`">
                <span class="fill" :style="{ height: hourHeight(h.invoices) }"></span>
                <span class="tick caption t-3">{{ h.hour }}</span>
              </div>
            </div>
          </div>
        </section>
      </div>

      <div class="grid auto-2">
        <section v-if="d.by_branch.length > 1" class="panel">
          <div class="panel-head"><h2>{{ $t('الفروع') }}</h2></div>
          <div class="panel-body flush">
            <div v-for="b in d.by_branch" :key="b.id" class="p-row">
              <span class="grow sm">{{ b.name }}</span>
              <span class="caption t-3">{{ $t('{0} فاتورة', [b.invoices]) }}</span>
              <span class="num sm">{{ fmtMoney(b.revenue, currency) }}</span>
            </div>
          </div>
        </section>

        <section v-if="d.by_staff.length" class="panel">
          <div class="panel-head"><h2>{{ $t('الموظفون') }}</h2></div>
          <div class="panel-body flush">
            <div v-for="u in d.by_staff" :key="u.id" class="p-row">
              <span class="grow sm">{{ u.name }}</span>
              <span class="caption t-3">{{ $t('{0} فاتورة', [u.invoices]) }}</span>
              <span class="num sm">{{ fmtMoney(u.revenue, currency) }}</span>
            </div>
          </div>
        </section>

        <section class="panel">
          <div class="panel-head"><h2>{{ $t('طرق الدفع') }}</h2></div>
          <div class="panel-body flush">
            <div v-for="p in d.by_payment" :key="p.method" class="p-row">
              <span class="grow sm">{{ METHOD[p.method] || p.method }}</span>
              <span class="caption t-3">{{ p.count }}</span>
              <span class="num sm">{{ fmtMoney(p.amount, currency) }}</span>
            </div>
          </div>
        </section>
      </div>

      <div class="grid auto-2">
        <section class="panel">
          <div class="panel-head">
            <h2>{{ $t('هيخلص قريب') }}</h2>
            <span class="caption t-3">{{ $t('على معدل البيع الحالي') }}</span>
          </div>
          <div class="panel-body flush">
            <UiEmpty v-if="!coverList.length" icon="check" :title="$t('مفيش حاجة على وشك تخلص')" />
            <div v-for="i in coverList" :key="i.variant_id + i.warehouse_id" class="p-row">
              <span class="stack grow" style="gap:0;min-width:0">
                <strong class="sm truncate">{{ i.name }}</strong>
                <span class="caption t-3">{{ i.warehouse }} · {{ $t('بيمشي {0} في اليوم', [fmtNum(i.rate, 2)]) }}</span>
              </span>
              <UiBadge :tone="i.days_left <= 3 ? 'danger' : 'warning'">{{ $t('{0} يوم', [i.days_left]) }}</UiBadge>
            </div>
          </div>
        </section>

        <section class="panel">
          <div class="panel-head">
            <h2>{{ $t('فلوس واقفة على الرف') }}</h2>
            <span class="caption t-3">{{ $t('مامشيش من 3 شهور') }}</span>
          </div>
          <div class="panel-body flush">
            <UiEmpty v-if="!dead.length" icon="check" :title="$t('كل حاجة بتتحرك')" />
            <div v-for="i in dead" :key="i.variant_id" class="p-row">
              <span class="stack grow" style="gap:0;min-width:0">
                <strong class="sm truncate">{{ i.name }}</strong>
                <span class="caption t-3">{{ i.last_sold ? $t('آخر بيعة {0}', [fmtRel(i.last_sold)]) : $t('مااتباعش خالص') }}</span>
              </span>
              <span class="num sm">{{ fmtMoney(i.tied_up, currency) }}</span>
            </div>
          </div>
        </section>
      </div>
    </template>
  </div>
</template>
<script setup lang="ts">
import { computed, ref } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiBadge, UiButton, UiEmpty, UiInput, UiSelect, UiSkeleton, UiStat, fmtMoney, fmtNum, fmtRel, toast } from '../../ui';
import { api, errText, qs as query } from '../../api';
import { me } from '../session';
import { useQueryState } from '../../shell/useQuery';
import { t } from '../../i18n';

const METHOD: Record<string, string> = { cash: t('كاش'), card: t('فيزا'), wallet: t('محفظة'), transfer: t('تحويل'), credit: t('آجل'), deposit: t('عربون') };
/**
 * The shop's own calendar, not this browser's. At two in the morning in Cairo the browser's UTC date is
 * still yesterday, and a window built from it misses everything the shop sold tonight — which is exactly
 * how a screen ends up showing zero while the till is busy.
 */
const zone = () => me.value?.tenant?.timezone || 'Africa/Cairo';
const iso = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: zone() });

const f = useQueryState({ from: '', to: '', branch_id: '' });
const d = ref<any>(null); const dead = ref<any[]>([]); const coverList = ref<any[]>([]);
const loading = ref(true); const preset = ref('30');
const branches = ref<any[]>([]);

const currency = computed(() => me.value?.tenant.currency || 'EGP');
const branchOptions = computed(() => [{ value: '', label: t('كل الفروع') }, ...branches.value.map((b: any) => ({ value: b.id, label: b.name }))]);
const presets = computed(() => [
  { value: '0', label: t('النهاردة') }, { value: '7', label: t('آخر 7 أيام') },
  { value: '30', label: t('آخر 30 يوم') }, { value: '90', label: t('آخر 90 يوم') },
]);
const peak = computed(() => Math.max(0, ...(d.value?.series || []).map((p: any) => Number(p.revenue))));
const hours = computed(() => {
  const by = new Map((d.value?.by_hour || []).map((h: any) => [Number(h.hour), h]));
  return Array.from({ length: 24 }, (_, hour) => by.get(hour) || { hour, invoices: 0, revenue: 0 });
});
const peakHour = computed(() => Math.max(1, ...hours.value.map((h: any) => Number(h.invoices))));
const barHeight = (v: any) => `${peak.value ? Math.max(2, (Number(v) / peak.value) * 100) : 2}%`;
const hourHeight = (v: any) => `${Math.max(2, (Number(v) / peakHour.value) * 100)}%`;

/** A number next to a number: this window against the one immediately before it. */
function delta(key: string): string {
  const now = Number(d.value?.totals?.[key] || 0);
  const was = Number(d.value?.previous?.[key] || 0);
  if (!was) return now ? t('مفيش مقارنة للمدة اللي قبلها') : '';
  const pct = Math.round(((now - was) / was) * 1000) / 10;
  return pct === 0 ? t('زي المدة اللي قبلها') : pct > 0 ? t('+{0}% عن المدة اللي قبلها', [pct]) : t('{0}% عن المدة اللي قبلها', [pct]);
}
function applyPreset(v: string) {
  const days = Number(v);
  f.value.from = iso(new Date(Date.now() - days * 86400000));
  f.value.to = iso(new Date());
  reload();
}
async function reload() {
  loading.value = true;
  try {
    // sending nothing lets the server answer with its own idea of "the last thirty days", which is the
    // only one that agrees with how the figures underneath are bucketed
    const p = { from: f.value.from || undefined, to: f.value.to || undefined, branch_id: f.value.branch_id || undefined };
    d.value = await api.get('/api/v1/analytics' + query(p));
    f.value.from = d.value.span.from; f.value.to = d.value.span.to;
    dead.value = (await api.get('/api/v1/analytics/dead-stock' + query({ days: 90, limit: 8 })).catch(() => ({ items: [] }))).items;
    coverList.value = (await api.get('/api/v1/analytics/cover' + query({ within: 14, limit: 8 })).catch(() => ({ items: [] }))).items;
  } catch (e) { toast.error(errText(e)); } finally { loading.value = false; }
}
async function boot() {
  try { branches.value = (await api.get('/api/v1/branches')).branches || []; } catch { branches.value = []; }
  await reload();
}
boot();
</script>

<style>
.chart{display:flex;align-items:flex-end;gap:3px;height:160px;padding:8px 0}
.chart.small{height:110px}
.chart .bar{flex:1;min-width:3px;display:flex;flex-direction:column;justify-content:flex-end;align-items:center;height:100%;position:relative}
.chart .fill{display:block;width:100%;border-radius:3px 3px 0 0;background:var(--brand);opacity:.85}
.chart .bar:hover .fill{opacity:1}
.chart .tick{position:absolute;bottom:-14px;font-size:9px}
.chart.small{margin-bottom:14px}
</style>
