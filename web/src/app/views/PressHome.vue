<template>
  <div class="stack lg">
    <PageHeader :title="$t('المطبعة النهارده')" :description="d ? dayText(d.today, true) : ''">
      <template #actions>
        <UiButton variant="outline" icon="layers" to="/press">{{ $t('الطلبات') }}</UiButton>
        <UiButton v-if="can('job.manage')" variant="primary" icon="plus" to="/press/new">{{ $t('طلب جديد') }}</UiButton>
      </template>
    </PageHeader>

    <dl class="vh-sum" :aria-busy="!d">
      <div><dt>{{ $t('بروفات مستنية الموافقة') }}</dt><dd :class="{ 't-warn': d?.proofs.sent.length }">{{ d ? d.proofs.sent.length : '–' }}</dd></div>
      <div><dt>{{ $t('رجعت بتعديل') }}</dt><dd :class="{ 't-bad': d?.proofs.changes.length }">{{ d ? d.proofs.changes.length : '–' }}</dd></div>
      <div><dt>{{ $t('متأخرة عن ميعادها') }}</dt><dd :class="{ 't-bad': d?.late.length }">{{ d ? d.late.length : '–' }}</dd></div>
      <div><dt>{{ $t('جاهزة للتسليم') }}</dt><dd :class="{ 't-ok': d?.ready.length }">{{ d ? d.ready.length : '–' }}</dd></div>
      <div v-if="can('job.money')"><dt>{{ $t('باقي عند العملاء') }}</dt><dd>{{ d ? fmtMoney(d.outstanding, cur) : '–' }}</dd></div>
      <div v-if="can('job.money')"><dt>{{ $t('أجور مستحقة') }}</dt><dd :class="{ 't-warn': d?.wages_owed }">{{ d ? fmtMoney(d.wages_owed, cur) : '–' }}</dd></div>
    </dl>

    <div class="vh-grid">
      <div class="stack">
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('بروفات مستنية موافقة العميل') }}</h2></div>
          <div class="panel-body flush">
            <UiSkeleton v-if="!d" :lines="3" style="padding:18px" />
            <p v-else-if="!d.proofs.sent.length" class="nf-none">{{ $t('مفيش بروفة مستنية. أول ما تبعت بروفة للعميل بتظهر هنا لحد ما يوافق.') }}</p>
            <div v-for="x in d?.proofs.sent || []" :key="x.proof_id" class="jb-row">
              <RouterLink :to="`/press/${x.id}`" class="jb-main" style="color:inherit;text-decoration:none"><strong class="sm">{{ x.customer_label }}<span v-if="x.title" class="t-3"> — {{ x.title }}</span></strong>
                <span class="jb-sum" :class="{ 'jb-late': ageDays(x.sent_at) >= 3 }">{{ $t('نسخة {0} — اتبعتت {1}', [x.version, ago(x.sent_at)]) }}</span></RouterLink>
              <UiButton v-if="can('job.manage')" size="sm" variant="outline" icon="whatsapp" :loading="busy === x.proof_id" @click="remind(x)">{{ $t('فكّره') }}</UiButton>
            </div>
          </div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('رجعت بتعديل') }}</h2></div>
          <div class="panel-body flush">
            <p v-if="d && !d.proofs.changes.length" class="nf-none">{{ $t('مفيش بروفة رجعت بتعديل.') }}</p>
            <RouterLink v-for="x in d?.proofs.changes || []" :key="x.proof_id" :to="`/press/${x.id}`" class="jb-row">
              <span class="jb-main"><strong class="sm">{{ x.customer_label }}<span v-if="x.title" class="t-3"> — {{ x.title }}</span></strong><span class="jb-sum">«{{ x.decision_note }}»</span></span>
              <span class="caption t-3">{{ ago(x.decided_at) }}</span>
            </RouterLink>
          </div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('متأخرة عن ميعادها') }}</h2></div>
          <div class="panel-body flush">
            <p v-if="d && !d.late.length" class="nf-none">{{ $t('مفيش طلب متأخر. تمام.') }}</p>
            <RouterLink v-for="j in d?.late || []" :key="j.id" :to="`/press/${j.id}`" class="jb-row">
              <span class="jb-main"><strong class="sm">{{ j.customer_label }}<span v-if="j.title" class="t-3"> — {{ j.title }}</span></strong><span class="jb-sum">{{ stageText(j, d.stages.print) }}</span></span>
              <span class="jb-late caption">{{ $t('متأخرة {0} يوم', [j.days]) }}</span>
            </RouterLink>
          </div>
        </section>
      </div>
      <aside class="stack">
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('جاهزة — تسليم أو تركيب') }}</h2></div>
          <div class="panel-body flush">
            <p v-if="d && !d.ready.length" class="nf-none">{{ $t('مفيش طلب جاهز مستني.') }}</p>
            <RouterLink v-for="j in d?.ready || []" :key="j.id" :to="`/press/${j.id}`" class="jb-row">
              <span class="jb-main"><strong class="sm">{{ j.customer_label }}<span v-if="j.title" class="t-3"> — {{ j.title }}</span></strong><span class="jb-sum">{{ j.install_at ? $t('التركيب {0}', [stampIn(j.install_at, tz)]) : '' }}</span></span>
              <span class="num sm" :class="j.left > 0 ? 't-warn' : 't-ok'">{{ j.left > 0 ? $t('باقي {0}', [fmtMoney(j.left, cur)]) : $t('خالص') }}</span>
            </RouterLink>
          </div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('مستنية العربون') }}</h2></div>
          <div class="panel-body flush">
            <p v-if="d && !d.awaiting.length" class="nf-none">{{ $t('كل عروض الأسعار اتردّ عليها.') }}</p>
            <RouterLink v-for="j in d?.awaiting || []" :key="j.id" :to="`/press/${j.id}`" class="jb-row">
              <span class="jb-main"><strong class="sm">{{ j.customer_label }}</strong><span class="jb-sum">{{ j.title || $t('طلب') }}</span></span>
              <span class="stack" style="gap:0;align-items:flex-end"><span class="num sm">{{ fmtMoney(j.total, cur) }}</span><span class="caption t-3">{{ $t('عربون {0}', [fmtMoney(j.deposit_required, cur)]) }}</span></span>
            </RouterLink>
          </div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('الشغل دلوقتي') }}</h2></div>
          <div class="panel-body flush">
            <p v-if="d && !inWork.length" class="nf-none">{{ $t('مفيش طلب في الشغل.') }}</p>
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
import { UiButton, UiSkeleton, fmtMoney, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { dayText, stampIn } from '../bookings';
import { stageText } from '../jobs';
import '../nursery.css';
import '../day.css';
import '../jobs.css';

/** The print shop's day: the proofs waiting on customers (and a nudge), the ones sent back, what is late, what is ready. */
const d = ref<any>(null); const busy = ref('');
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
const inWork = computed(() => (d.value?.counts || []).filter((x: any) => x.status === 'in_progress').sort((a: any, b: any) => b.n - a.n));
const ageDays = (s: string) => (s ? Math.floor((Date.now() - Date.parse(s)) / 86400000) : 0);
const ago = (s: string) => { const n = ageDays(s); return n <= 0 ? t('النهارده') : n === 1 ? t('امبارح') : t('من {0} يوم', [n]); };
async function remind(x: any) {
  busy.value = x.proof_id;
  try { const r = await api.post(`/api/v1/press/proofs/${x.proof_id}/send`, {}); toast[r.sent ? 'success' : 'error'](r.sent ? t('اتبعتت للعميل تاني على واتساب') : t('الواتساب ماوصلش — كلّم العميل')); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function load() { try { d.value = await api.get('/api/v1/jobs/home'); } catch (e) { if (!d.value) toast.error(errText(e)); } }
let poll: any = null;
onMounted(() => { load(); poll = setInterval(load, 60000); });
onBeforeUnmount(() => clearInterval(poll));
</script>
