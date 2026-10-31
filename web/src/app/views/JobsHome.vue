<template>
  <div class="stack lg">
    <PageHeader :title="$t('الورشة النهارده')" :description="d ? dayText(d.today, true) : ''">
      <template #actions>
        <UiButton variant="outline" icon="layers" to="/jobs">{{ $t('الشغلانات') }}</UiButton>
        <UiButton v-if="can('job.manage')" variant="primary" icon="plus" to="/jobs/new">{{ $t('شغلانة جديدة') }}</UiButton>
      </template>
    </PageHeader>

    <UiAlert v-if="d && !d.trades.length && can('job.manage')" tone="info">
      {{ $t('أول خطوة: اختار حرفة الورشة (ألوميتال، حدادة، نجارة…) عشان الأصناف والمراحل تتجهز لوحدها.') }}
      <UiButton size="sm" variant="outline" to="/jobs/setup" style="margin-inline-start:10px">{{ $t('إعداد الورشة') }}</UiButton>
    </UiAlert>

    <dl class="vh-sum" :aria-busy="!d">
      <div><dt>{{ $t('معاينات النهارده') }}</dt><dd>{{ d ? d.visits.length : '–' }}</dd></div>
      <div><dt>{{ $t('متأخرة عن ميعادها') }}</dt><dd :class="{ 't-bad': d?.late.length }">{{ d ? d.late.length : '–' }}</dd></div>
      <div><dt>{{ $t('جاهزة للتركيب') }}</dt><dd :class="{ 't-ok': d?.ready.length }">{{ d ? d.ready.length : '–' }}</dd></div>
      <div><dt>{{ $t('مستنية العربون') }}</dt><dd :class="{ 't-warn': d?.awaiting.length }">{{ d ? d.awaiting.length : '–' }}</dd></div>
      <div v-if="can('job.money')"><dt>{{ $t('باقي عند العملاء') }}</dt><dd>{{ d ? fmtMoney(d.outstanding, cur) : '–' }}</dd></div>
      <div v-if="can('job.money')"><dt>{{ $t('أجور مستحقة') }}</dt><dd :class="{ 't-warn': d?.wages_owed }">{{ d ? fmtMoney(d.wages_owed, cur) : '–' }}</dd></div>
    </dl>

    <div class="vh-grid">
      <div class="stack">
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('معاينات النهارده') }}</h2></div>
          <div class="panel-body flush">
            <UiSkeleton v-if="!d" :lines="3" style="padding:18px" />
            <p v-else-if="!d.visits.length" class="nf-none">{{ $t('مفيش معاينات النهارده.') }}</p>
            <RouterLink v-for="j in d?.visits || []" :key="j.id" :to="`/jobs/${j.id}`" class="jb-row">
              <span class="jb-main"><strong class="sm">{{ j.customer_label }}<span v-if="j.title" class="t-3"> — {{ j.title }}</span></strong><span class="jb-sum">{{ [timeIn(j.visit_at, tz), j.address].filter(Boolean).join(' · ') }}</span></span>
              <UiBadge tone="info">{{ TRADE()[j.trade] }}</UiBadge>
            </RouterLink>
          </div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('متأخرة عن ميعادها') }}</h2></div>
          <div class="panel-body flush">
            <p v-if="d && !d.late.length" class="nf-none">{{ $t('مفيش شغلانة متأخرة. تمام.') }}</p>
            <RouterLink v-for="j in d?.late || []" :key="j.id" :to="`/jobs/${j.id}`" class="jb-row">
              <span class="jb-main"><strong class="sm">{{ j.customer_label }}<span v-if="j.title" class="t-3"> — {{ j.title }}</span></strong><span class="jb-sum">{{ stageText(j, d.stages[j.trade] || []) }}</span></span>
              <span class="jb-late caption">{{ $t('متأخرة {0} يوم', [j.days]) }}</span>
            </RouterLink>
          </div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('جاهزة — تركيب أو تسليم') }}</h2></div>
          <div class="panel-body flush">
            <p v-if="d && !d.ready.length" class="nf-none">{{ $t('مفيش شغلانة جاهزة مستنية.') }}</p>
            <RouterLink v-for="j in d?.ready || []" :key="j.id" :to="`/jobs/${j.id}`" class="jb-row">
              <span class="jb-main"><strong class="sm">{{ j.customer_label }}<span v-if="j.title" class="t-3"> — {{ j.title }}</span></strong>
                <span class="jb-sum">{{ j.install_at ? $t('التركيب {0}', [stampIn(j.install_at, tz)]) : $t('لسه مفيش ميعاد تركيب') }}</span></span>
              <span class="num sm" :class="j.left > 0 ? 't-warn' : 't-ok'">{{ j.left > 0 ? $t('باقي {0}', [fmtMoney(j.left, cur)]) : $t('خالص') }}</span>
            </RouterLink>
          </div>
        </section>
      </div>
      <aside class="stack">
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('مستنية العربون') }}</h2></div>
          <div class="panel-body flush">
            <p v-if="d && !d.awaiting.length" class="nf-none">{{ $t('كل عروض الأسعار اتردّ عليها.') }}</p>
            <RouterLink v-for="j in d?.awaiting || []" :key="j.id" :to="`/jobs/${j.id}`" class="jb-row">
              <span class="jb-main"><strong class="sm">{{ j.customer_label }}</strong><span class="jb-sum">{{ j.title || TRADE()[j.trade] }}<template v-if="j.quote_version > 1"> · {{ $t('نسخة {0}', [j.quote_version]) }}</template></span></span>
              <span class="stack" style="gap:0;align-items:flex-end"><span class="num sm">{{ fmtMoney(j.total, cur) }}</span><span class="caption t-3">{{ $t('عربون {0}', [fmtMoney(j.deposit_required, cur)]) }}</span></span>
            </RouterLink>
          </div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('تركيبات الأسبوع') }}</h2></div>
          <div class="panel-body flush">
            <p v-if="d && !d.installs.length" class="nf-none">{{ $t('مفيش تركيبات متحددة الأسبوع ده.') }}</p>
            <RouterLink v-for="j in d?.installs || []" :key="j.id" :to="`/jobs/${j.id}`" class="jb-row">
              <span class="jb-main"><strong class="sm">{{ j.customer_label }}</strong><span class="jb-sum">{{ [j.title, j.address].filter(Boolean).join(' · ') }}</span></span>
              <span class="caption t-2">{{ stampIn(j.install_at, tz) }}</span>
            </RouterLink>
          </div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('الشغل دلوقتي') }}</h2></div>
          <div class="panel-body flush">
            <p v-if="d && !inWork.length" class="nf-none">{{ $t('مفيش شغلانة في التنفيذ.') }}</p>
            <div v-for="x in inWork" :key="x.trade + x.stage" class="nf-row"><span class="grow sm">{{ x.stage }}<span v-if="d.trades.length > 1" class="caption t-3"> · {{ TRADE()[x.trade] }}</span></span><span class="num sm">{{ x.n }}</span></div>
          </div>
        </section>
      </aside>
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiAlert, UiBadge, UiButton, UiSkeleton, fmtMoney, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, me } from '../session';
import { dayText, stampIn, timeIn } from '../bookings';
import { TRADE, stageText } from '../jobs';
import '../nursery.css';
import '../day.css';
import '../jobs.css';

/** The workshop's day: the visits, what is late, what is ready to fit, deposits not yet in, the week's fittings, and where the work stands. */
const d = ref<any>(null);
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
const inWork = computed(() => (d.value?.counts || []).filter((x: any) => x.status === 'in_progress').sort((a: any, b: any) => b.n - a.n));
async function load() { try { d.value = await api.get('/api/v1/jobs/home'); } catch (e) { if (!d.value) toast.error(errText(e)); } }
let poll: any = null;
onMounted(() => { load(); poll = setInterval(load, 60000); });
onBeforeUnmount(() => clearInterval(poll));
</script>
