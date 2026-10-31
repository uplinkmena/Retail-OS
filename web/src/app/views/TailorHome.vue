<template>
  <div class="stack lg">
    <PageHeader :title="$t('التفصيل النهارده')" :description="d ? dayText(d.today, true) : ''">
      <template #actions>
        <UiButton variant="outline" icon="ruler" to="/tailor/measures">{{ $t('ملف المقاسات') }}</UiButton>
        <UiButton variant="outline" icon="layers" to="/tailor">{{ $t('طلبات التفصيل') }}</UiButton>
        <UiButton v-if="can('job.manage')" variant="primary" icon="plus" to="/tailor/new">{{ $t('طلبية تفصيل جديدة') }}</UiButton>
      </template>
    </PageHeader>

    <dl class="vh-sum" :aria-busy="!d">
      <div><dt>{{ $t('بروفات النهارده وبكره') }}</dt><dd>{{ d ? d.fittings.length : '–' }}</dd></div>
      <div><dt>{{ $t('متأخرة عن ميعادها') }}</dt><dd :class="{ 't-bad': d?.late.length }">{{ d ? d.late.length : '–' }}</dd></div>
      <div><dt>{{ $t('جاهزة للتسليم') }}</dt><dd :class="{ 't-ok': d?.ready.length }">{{ d ? d.ready.length : '–' }}</dd></div>
      <div><dt>{{ $t('مستنية العربون') }}</dt><dd :class="{ 't-warn': d?.awaiting.length }">{{ d ? d.awaiting.length : '–' }}</dd></div>
      <div v-if="can('job.money')"><dt>{{ $t('باقي عند العملاء') }}</dt><dd>{{ d ? fmtMoney(d.outstanding, cur) : '–' }}</dd></div>
      <div v-if="can('job.money')"><dt>{{ $t('أجور مستحقة') }}</dt><dd :class="{ 't-warn': d?.wages_owed }">{{ d ? fmtMoney(d.wages_owed, cur) : '–' }}</dd></div>
    </dl>

    <!-- the next two weeks, in pieces: before the Eid this is the number that matters -->
    <section class="panel">
      <div class="panel-head"><h2>{{ $t('حِمل الأسبوعين') }}</h2><span class="caption t-3">{{ $t('عدد القطع المطلوبة كل يوم') }}</span></div>
      <div class="panel-body">
        <UiSkeleton v-if="!d" :lines="3" />
        <ol v-else class="th-load" :aria-label="$t('القطع المطلوبة كل يوم')">
          <li v-for="x in days" :key="x.day" :class="{ today: x.day === d.today, fri: x.fri, heavy: x.pieces >= heavyAt }" :title="`${dayText(x.day)}: ${x.pieces}`">
            <span class="th-n num">{{ x.pieces || '' }}</span>
            <span class="th-bar" aria-hidden="true"><i :style="{ blockSize: `${x.pieces ? Math.max(8, (x.pieces / maxPieces) * 100) : 0}%` }"></i></span>
            <span class="th-d">{{ x.name }}</span><span class="th-dn num">{{ x.num }}</span>
          </li>
        </ol>
        <p v-if="d && !d.load.length" class="caption t-3" style="margin:10px 0 0">{{ $t('مفيش قطع مطلوبة في الأسبوعين الجايين — اللي بتحط له ميعاد تسليم بيظهر هنا.') }}</p>
      </div>
    </section>

    <div class="vh-grid">
      <div class="stack">
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('بروفات النهارده وبكره') }}</h2></div>
          <div class="panel-body flush">
            <UiSkeleton v-if="!d" :lines="3" style="padding:18px" />
            <p v-else-if="!d.fittings.length" class="nf-none">{{ $t('مفيش بروفات النهارده ولا بكره.') }}</p>
            <RouterLink v-for="j in d?.fittings || []" :key="j.id" :to="`/tailor/${j.id}`" class="jb-row">
              <span class="jb-main"><strong class="sm">{{ j.customer_label }}<span v-if="j.title" class="t-3"> — {{ j.title }}</span></strong><span class="jb-sum">{{ stampIn(j.fitting_at, tz) }}</span></span>
              <UiBadge tone="info">{{ $t('بروفة') }}</UiBadge>
            </RouterLink>
          </div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('متأخرة عن ميعادها') }}</h2></div>
          <div class="panel-body flush">
            <p v-if="d && !d.late.length" class="nf-none">{{ $t('مفيش طلبية متأخرة. تمام.') }}</p>
            <RouterLink v-for="j in d?.late || []" :key="j.id" :to="`/tailor/${j.id}`" class="jb-row">
              <span class="jb-main"><strong class="sm">{{ j.customer_label }}<span v-if="j.title" class="t-3"> — {{ j.title }}</span></strong><span class="jb-sum">{{ stageText(j, d.stages.tailor) }}</span></span>
              <span class="jb-late caption">{{ $t('متأخرة {0} يوم', [j.days]) }}</span>
            </RouterLink>
          </div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('جاهزة للتسليم') }}</h2></div>
          <div class="panel-body flush">
            <p v-if="d && !d.ready.length" class="nf-none">{{ $t('مفيش طلبية جاهزة مستنية.') }}</p>
            <RouterLink v-for="j in d?.ready || []" :key="j.id" :to="`/tailor/${j.id}`" class="jb-row">
              <span class="jb-main"><strong class="sm">{{ j.customer_label }}<span v-if="j.title" class="t-3"> — {{ j.title }}</span></strong></span>
              <span class="num sm" :class="j.left > 0 ? 't-warn' : 't-ok'">{{ j.left > 0 ? $t('باقي {0}', [fmtMoney(j.left, cur)]) : $t('خالص') }}</span>
            </RouterLink>
          </div>
        </section>
      </div>
      <aside class="stack">
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('مستنية العربون') }}</h2></div>
          <div class="panel-body flush">
            <p v-if="d && !d.awaiting.length" class="nf-none">{{ $t('كل الطلبيات اتردّ عليها.') }}</p>
            <RouterLink v-for="j in d?.awaiting || []" :key="j.id" :to="`/tailor/${j.id}`" class="jb-row">
              <span class="jb-main"><strong class="sm">{{ j.customer_label }}</strong><span class="jb-sum">{{ j.title || $t('طلبية') }}</span></span>
              <span class="stack" style="gap:0;align-items:flex-end"><span class="num sm">{{ fmtMoney(j.total, cur) }}</span><span class="caption t-3">{{ $t('عربون {0}', [fmtMoney(j.deposit_required, cur)]) }}</span></span>
            </RouterLink>
          </div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('الشغل دلوقتي') }}</h2></div>
          <div class="panel-body flush">
            <p v-if="d && !inWork.length" class="nf-none">{{ $t('مفيش طلبية في الشغل.') }}</p>
            <div v-for="x in inWork" :key="x.stage" class="nf-row"><span class="grow sm">{{ x.stage }}</span><span class="num sm">{{ x.n }}</span></div>
          </div>
        </section>
      </aside>
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiBadge, UiButton, UiSkeleton, fmtMoney, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, me } from '../session';
import { addDays, dayText, stampIn } from '../bookings';
import { stageText } from '../jobs';
import '../nursery.css';
import '../day.css';
import '../jobs.css';

/** The tailor's day: the fittings, what is late, what is ready — and the next two weeks in pieces. */
const d = ref<any>(null);
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
const inWork = computed(() => (d.value?.counts || []).filter((x: any) => x.status === 'in_progress').sort((a: any, b: any) => b.n - a.n));
const WD = ['ح', 'ن', 'ث', 'ر', 'خ', 'ج', 'س'];
const days = computed(() => {
  if (!d.value) return [];
  const by = new Map<string, number>((d.value.load || []).map((x: any) => [x.day, x.pieces]));
  return Array.from({ length: 14 }, (_, i) => { const day = addDays(d.value.today, i); const dt = new Date(`${day}T12:00:00Z`); return { day, pieces: by.get(day) || 0, name: WD[dt.getUTCDay()], num: dt.getUTCDate(), fri: dt.getUTCDay() === 5 }; });
});
const maxPieces = computed(() => Math.max(1, ...days.value.map((x) => x.pieces)));
const heavyAt = computed(() => Math.max(6, Math.ceil(maxPieces.value * 0.75)));
async function load() { try { d.value = await api.get('/api/v1/jobs/home'); } catch (e) { if (!d.value) toast.error(errText(e)); } }
let poll: any = null;
onMounted(() => { load(); poll = setInterval(load, 60000); });
onBeforeUnmount(() => clearInterval(poll));
</script>
<style>
.th-load{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(14,minmax(0,1fr));gap:6px;align-items:end}
.th-load li{display:flex;flex-direction:column;align-items:center;gap:4px;padding:6px 2px;border-radius:var(--r-2);font-size:11px;color:var(--ink-3)}
.th-load li.today{background:var(--brand-soft);color:var(--ink)}
.th-load li.fri{opacity:.55}
.th-n{min-height:16px;font-size:13px;font-weight:700;color:var(--ink)}
.th-bar{width:100%;max-width:28px;height:74px;display:flex;align-items:flex-end;border-radius:6px;background:var(--tile-2);overflow:hidden}
.th-bar i{display:block;width:100%;border-radius:6px 6px 0 0;background:var(--ink-3);transition:block-size var(--t-base) var(--ease)}
.th-load li.heavy .th-bar i{background:var(--warn)}
.th-load li.today .th-bar i{background:var(--brand)}
.th-d{font-weight:600}
.th-dn{font-size:11px}
@media (max-width:640px){.th-load{gap:3px}.th-bar{height:56px}.th-d{display:none}}
</style>
