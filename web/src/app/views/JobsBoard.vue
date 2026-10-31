<template>
  <div class="stack lg">
    <PageHeader :title="w.jobs" :description="w.boardHint">
      <template #actions><UiButton v-if="kind === 'tailor' && can('job.view')" variant="outline" icon="ruler" to="/tailor/measures">{{ $t('ملف المقاسات') }}</UiButton><UiButton v-if="can('job.manage')" variant="primary" icon="plus" :to="`${base}/new`">{{ w.newJob }}</UiButton></template>
    </PageHeader>
    <div class="vps-bar">
      <UiInput v-model="q" icon="search" :placeholder="$t('اسم العميل أو موبايله أو رقم الشغلانة')" :aria-label="$t('بحث')" style="flex:1 1 260px;max-width:420px" />
      <div v-if="trades.length > 1" class="vci-chips" role="group" :aria-label="$t('الحرفة')">
        <button type="button" class="bk-chip" :class="{ on: !trade }" :aria-pressed="!trade" @click="trade = ''">{{ $t('الكل') }}</button>
        <button v-for="t in trades" :key="t" type="button" class="bk-chip" :class="{ on: trade === t }" :aria-pressed="trade === t" @click="trade = trade === t ? '' : t">{{ TRADE()[t] }}</button>
      </div>
      <span class="grow"></span>
      <div class="vci-chips" role="tablist">
        <button v-for="tb in TABS" :key="tb.value" type="button" role="tab" class="bk-chip" :class="{ on: tab === tb.value }" :aria-selected="tab === tb.value" @click="tab = tb.value">{{ tb.label }}</button>
      </div>
    </div>

    <UiSkeleton v-if="!items" :lines="8" />
    <UiEmpty v-else-if="!items.length" :icon="kind === 'tailor' ? 'scissors' : kind === 'press' ? 'printer' : 'tool'" :title="tab === 'open' ? (q ? $t('مفيش نتيجة') : kind === 'tailor' ? $t('لسه مفيش طلبيات') : kind === 'press' ? $t('لسه مفيش طلبات') : $t('لسه مفيش شغلانات')) : $t('مفيش حاجة هنا')" :text="tab === 'open' && !q ? (kind === 'tailor' ? $t('خد مقاس أول عميل وسجّل طلبيته.') : kind === 'press' ? $t('سجّل أول طلب — عرض سعر بالمقاس والكمية.') : $t('سجّل أول معاينة أو اعمل عرض سعر على طول.')) : ''">
      <UiButton v-if="tab === 'open' && !q && can('job.manage')" variant="primary" icon="plus" :to="`${base}/new`">{{ w.newJob }}</UiButton>
    </UiEmpty>

    <!-- the board -->
    <div v-else-if="tab === 'open'" class="jbd" :class="{ wide: columns.length > 4 }">
      <section v-for="col in columns" :key="col.key" class="jbd-col">
        <h2 class="jbd-h"><span>{{ col.label }}</span><span class="jbd-n">{{ col.items.length }}</span></h2>
        <p v-if="!col.items.length" class="caption t-3 jbd-none">{{ col.empty }}</p>
        <RouterLink v-for="j in col.items" :key="j.id" :to="`${base}/${j.id}`" class="jbd-card" :class="{ late: isLate(j) }">
          <span class="row between" style="gap:8px"><strong class="sm truncate">{{ j.customer_label }}</strong><span class="caption t-3 mono ltr">{{ j.code }}</span></span>
          <span class="jb-sum">{{ j.title || j.summary || TRADE()[j.trade] }}</span>
          <span v-if="kind === 'tailor' && j.pieces" class="caption t-2">{{ $t('{0} قطعة', [fmtNum(Number(j.pieces))]) }}<template v-if="j.fitting_at && ['approved', 'in_progress'].includes(j.status)"> · {{ $t('بروفة {0}', [stampIn(j.fitting_at, tz)]) }}</template></span>
          <span v-if="kind === 'press' && j.proof_status && ['in_progress', 'approved'].includes(j.status)" class="caption" :class="{ 't-warn': j.proof_status === 'sent', 't-ok': j.proof_status === 'approved', 't-bad': j.proof_status === 'changes' }">{{ PROOF_STATUS()[j.proof_status] }}</span>
          <span v-if="j.status === 'in_progress' && kind === 'workshop'" class="jb-stages"><span class="jb-stage on"><span class="n">{{ stageNo(j) }}</span>{{ j.stage }}</span></span>
          <span v-else-if="j.status === 'quoted' || j.status === 'approved'" class="caption t-warn">{{ $t('عربون {0}', [fmtMoney(j.deposit_required, cur)]) }}<template v-if="j.paid"> · {{ $t('اتدفع {0}', [fmtMoney(j.paid - j.refunded, cur)]) }}</template></span>
          <span v-else-if="j.status === 'visit' && j.visit_at" class="caption t-2">{{ stampIn(j.visit_at, tz) }}</span>
          <span v-else-if="j.status === 'ready'" class="caption" :class="j.install_at ? 't-2' : 't-warn'">{{ j.install_at ? $t('التركيب {0}', [stampIn(j.install_at, tz)]) : $t('حدد ميعاد التركيب') }}</span>
          <span class="row between caption t-3" style="gap:8px">
            <span v-if="j.due_on" :class="{ 'jb-late': isLate(j) }">{{ isLate(j) ? $t('متأخرة — {0}', [dayText(j.due_on)]) : $t('تسليم {0}', [dayText(j.due_on)]) }}</span><span v-else></span>
            <span v-if="j.lead_name">{{ j.lead_name }}</span>
          </span>
        </RouterLink>
      </section>
    </div>

    <!-- done / cancelled -->
    <section v-else class="panel">
      <ul class="blx">
        <li v-for="j in items" :key="j.id">
          <RouterLink :to="`${base}/${j.id}`" class="jb-row">
            <span class="jb-main"><strong class="sm">{{ j.customer_label }}<span v-if="j.title" class="t-3"> — {{ j.title }}</span></strong><span class="jb-sum">{{ j.summary }}</span></span>
            <span class="stack" style="gap:0;align-items:flex-end"><span class="num sm">{{ fmtMoney(j.total, cur) }}</span><span class="caption t-3 mono ltr">{{ j.code }}</span></span>
          </RouterLink>
        </li>
      </ul>
    </section>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiButton, UiEmpty, UiInput, UiSkeleton, fmtMoney, fmtNum, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { dayText, stampIn } from '../bookings';
import { TRADE, PROOF_STATUS, useVertical } from '../jobs';
import '../bookings.css';
import '../books.css';
import '../jobs.css';

/** The board: every open job in the column of where it stands; the closed ones as a list. */
const { kind, base, w } = useVertical();
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
const TABS = [{ value: 'open', label: t('المفتوحة') }, { value: 'done', label: t('اتسلّمت') }, { value: 'cancelled', label: t('اتلغت') }];
const tab = ref('open'); const q = ref(''); const trade = ref(''); const items = ref<any[] | null>(null);
const trades = ref<string[]>([]); const stages = ref<Record<string, string[]>>({});
const today = computed(() => new Date().toLocaleDateString('en-CA', { timeZone: tz.value }));
const isLate = (j: any) => !!j.due_on && j.due_on < today.value && ['approved', 'in_progress'].includes(j.status);
const stageNo = (j: any) => Math.max(1, (stages.value[j.trade] || []).indexOf(j.stage) + 1);
let timer: any = null;
async function load() {
  try { items.value = (await api.get(`/api/v1/jobs?tab=${tab.value}&q=${encodeURIComponent(q.value.trim())}${trade.value ? `&trade=${trade.value}` : ''}`)).items; }
  catch (e) { toast.error(errText(e)); items.value = []; }
}
watch([q, trade], () => { clearTimeout(timer); timer = setTimeout(load, 250); });
watch(tab, () => { items.value = null; load(); });
const columns = computed(() => {
  const col = (key: string, label: string, empty: string, st: string[], stage?: string) => ({ key, label, empty, items: (items.value || []).filter((j) => st.includes(j.status) && (stage === undefined || j.stage === stage)) });
  // the tailor and the print shop each have their own stages: one column for every one
  if (kind.value !== 'workshop') {
    const own = kind.value === 'tailor' ? 'tailor' : 'print';
    return [col('new', kind.value === 'tailor' ? t('طلبيات جديدة') : t('طلبات جديدة'), t('مفيش جديد.'), ['enquiry', 'visit', 'quoted', 'approved']),
      ...(stages.value[own] || []).map((s) => col(`s-${s}`, s, t('مفيش.'), ['in_progress'], s)), col('ready', t('جاهزة'), t('مفيش.'), ['ready'])];
  }
  return [col('new', t('طلبات ومعاينات'), t('مفيش طلبات جديدة.'), ['enquiry', 'visit']), col('quote', t('عروض أسعار'), t('مفيش عرض سعر مستني.'), ['quoted', 'approved']),
    col('work', t('في التنفيذ'), t('مفيش شغل في الورشة دلوقتي.'), ['in_progress']), col('ready', t('جاهزة'), t('مفيش شغلانة جاهزة.'), ['ready'])];
});
onMounted(async () => {
  load();
  try { const s = await api.get('/api/v1/jobs/setup'); trades.value = s.settings.trades; stages.value = s.settings.stages; } catch { /* the board still shows */ }
});
</script>
<style>
.vps-bar{display:flex;flex-wrap:wrap;gap:12px;align-items:center}
.vci-chips{display:flex;flex-wrap:wrap;gap:8px}
.jbd{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px;align-items:start}
.jbd.wide{grid-template-columns:repeat(auto-fit,minmax(176px,1fr))}
.jbd-col{display:flex;flex-direction:column;gap:8px;padding:10px;border-radius:var(--r-3);background:var(--tile-2);min-height:160px}
.jbd-h{display:flex;align-items:center;justify-content:space-between;margin:0;padding:4px 6px 8px;font-size:var(--fs-sm);font-weight:600;color:var(--ink-2)}
.jbd-n{min-width:22px;height:22px;padding:0 7px;border-radius:999px;display:grid;place-items:center;background:var(--tile);color:var(--ink-2);font-size:12px;font-variant-numeric:tabular-nums}
.jbd-none{margin:0;padding:6px}
.jbd-card{display:flex;flex-direction:column;gap:6px;padding:12px;border-radius:var(--r-2);background:var(--tile);border:1px solid var(--line);box-shadow:var(--shadow-1);color:inherit;text-decoration:none!important;transition:border-color var(--t-fast),transform var(--t-fast)}
.jbd-card:hover{border-color:var(--line-strong);transform:translateY(-1px)}
.jbd-card.late{border-inline-start:3px solid var(--bad)}
@media (max-width:1100px){.jbd{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media (max-width:640px){.jbd{display:flex;overflow-x:auto;gap:10px;padding-bottom:6px;scroll-snap-type:x mandatory}.jbd-col{flex:0 0 84%;scroll-snap-align:start}}
</style>
