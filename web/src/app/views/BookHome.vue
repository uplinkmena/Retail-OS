<template>
  <div class="stack lg">
    <PageHeader :title="$t('المكتبة النهارده')" :description="d ? dayText(d.today, true) : ''">
      <template #actions>
        <UiButton v-if="can('print.counter')" variant="outline" icon="printer" to="/print">{{ $t('التصوير') }}</UiButton>
        <UiButton v-if="can('book.view')" variant="primary" icon="book" to="/lists">{{ $t('قوايم المدارس') }}</UiButton>
      </template>
    </PageHeader>

    <dl class="vh-sum" :aria-busy="!d">
      <div><dt>{{ $t('قوايم مستنية تجهيز') }}</dt><dd :class="{ 't-warn': d?.counts.requests }">{{ d ? d.counts.requests : '–' }}</dd></div>
      <div><dt>{{ $t('جاهزة للاستلام') }}</dt><dd>{{ d ? d.counts.ready : '–' }}</dd></div>
      <div><dt>{{ $t('شغلانات تصوير') }}</dt><dd>{{ d ? d.counts.jobs : '–' }}</dd></div>
      <div><dt>{{ $t('مستنيين كتب') }}</dt><dd>{{ d ? d.counts.waiting : '–' }}</dd></div>
      <div v-if="can('report.view') || can('pos.sell')"><dt>{{ $t('قوايم اتباعت النهارده') }}</dt><dd>{{ d ? d.counts.lists_sold : '–' }}<span v-if="d?.counts.lists_total" class="vh-dd2">{{ fmtMoney(d.counts.lists_total, cur) }}</span></dd></div>
    </dl>

    <div class="vh-grid">
      <div class="stack">
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('طلبات القوايم') }}</h2><UiButton size="sm" variant="ghost" to="/list-orders">{{ $t('الكل') }}</UiButton></div>
          <div class="panel-body flush">
            <UiSkeleton v-if="!d" :lines="4" style="padding:18px" />
            <p v-else-if="!d.orders.length" class="nf-none">{{ $t('مفيش طلبات قوايم مستنية. الطلبات بتيجي من التطبيق أو من صفحة القايمة.') }}</p>
            <RouterLink v-for="o in d?.orders || []" :key="o.id" :to="`/list-orders?open=${o.id}`" class="nf-row bhm-row">
              <span class="grow stack" style="gap:0"><strong class="sm">{{ o.customer_label }}</strong><span class="caption t-3">{{ o.school }}، {{ o.grade }}<template v-if="o.source === 'online'">، {{ $t('من التطبيق') }}</template></span></span>
              <span class="num sm">{{ fmtMoney(o.total, cur) }}</span>
              <UiBadge :tone="ORDER_TONE[o.status]" dot>{{ o.status === 'request' ? $t('جهّزها') : $t('مستنية تتسلّم') }}</UiBadge>
            </RouterLink>
          </div>
        </section>
        <section v-if="can('print.counter')" class="panel">
          <div class="panel-head"><h2>{{ $t('طابور التصوير') }}</h2><UiButton size="sm" variant="ghost" to="/print">{{ $t('افتح العداد') }}</UiButton></div>
          <div class="panel-body flush">
            <p v-if="d && !d.jobs.length" class="nf-none">{{ $t('مفيش شغلانات مستنية.') }}</p>
            <RouterLink v-for="x in d?.jobs || []" :key="x.id" to="/print" class="nf-row bhm-row" :class="{ bad: x.status === 'queued' && x.due_at && Date.parse(x.due_at) < Date.now() }">
              <span class="grow stack" style="gap:0"><strong class="sm">{{ x.customer_label || x.code }}</strong><span class="caption t-3">{{ specLine(x.spec) }}</span></span>
              <span class="caption" :class="x.status === 'queued' && x.due_at && Date.parse(x.due_at) < Date.now() ? 't-bad' : 't-2'">{{ x.status === 'ready' ? $t('جاهزة') : x.due_at ? timeIn(x.due_at, tz) : '' }}</span>
            </RouterLink>
          </div>
        </section>
      </div>
      <aside class="stack">
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('كتب محجوزة') }}</h2><UiButton size="sm" variant="ghost" to="/holds">{{ $t('الكل') }}</UiButton></div>
          <div class="panel-body flush">
            <p v-if="d && !d.books.length" class="nf-none">{{ $t('محدش حاجز كتب دلوقتي.') }}</p>
            <RouterLink v-for="b in d?.books || []" :key="b.id" to="/holds" class="nf-row bhm-row">
              <span class="grow stack" style="gap:0"><strong class="sm">{{ b.name }}</strong><span class="caption t-3">{{ [b.grade, b.subject].filter(Boolean).join('، ') }}</span></span>
              <span class="stack" style="gap:0;align-items:flex-end"><span class="caption t-warn">{{ $t('{0} مستني', [b.waiting]) }}</span><span v-if="b.held" class="caption t-2">{{ $t('{0} محجوز', [b.held]) }}</span></span>
            </RouterLink>
          </div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('قوايم ناقصها حاجات') }}</h2></div>
          <div class="panel-body flush">
            <p v-if="d && !d.short.length" class="nf-none">{{ $t('كل القوايم كاملة على الرف.') }}</p>
            <RouterLink v-for="l in d?.short || []" :key="l.id" :to="`/lists/${l.id}`" class="nf-row bhm-row">
              <span class="grow stack" style="gap:0"><strong class="sm">{{ l.school }}</strong><span class="caption t-3">{{ l.grade }}</span></span>
              <span class="stack" style="gap:0;align-items:flex-end"><span v-if="l.short" class="caption t-bad">{{ $t('{0} ناقص', [l.short]) }}</span><span v-if="l.unmapped" class="caption t-warn">{{ $t('{0} مش متحدد', [l.unmapped]) }}</span></span>
            </RouterLink>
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
import { dayText, timeIn } from '../bookings';
import { ORDER_TONE, specLine } from '../books';
import '../nursery.css';
import '../books.css';
import '../day.css';

/** The bookshop's day: lists to pack and hand over, copies to run, books parents wait for, and lists the shelf cannot fill. */
const d = ref<any>(null);
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
async function load() { try { d.value = await api.get('/api/v1/book/home'); } catch (e) { if (!d.value) toast.error(errText(e)); } }
let poll: any = null;
onMounted(() => { load(); poll = setInterval(load, 60000); });
onBeforeUnmount(() => clearInterval(poll));
</script>
<style>
.bhm-row{color:inherit;text-decoration:none}
.bhm-row:hover{background:var(--tile-2)}
.vh-dd2{display:block;font-size:var(--fs-sm);font-weight:400;color:var(--ink-2)}
</style>
