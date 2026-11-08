<template>
  <div class="stack lg">
    <PageHeader :title="$t('المحل النهارده')" :description="d ? dayText(d.today, true) : ''">
      <template #actions>
        <UiButton variant="outline" icon="eye" to="/optics/rx">{{ $t('مقاسات النظر') }}</UiButton>
        <UiButton v-if="can('job.manage')" variant="primary" icon="glasses" to="/optics/new">{{ $t('نظارة جديدة') }}</UiButton>
      </template>
    </PageHeader>
    <dl class="vh-sum" :aria-busy="!d">
      <div><dt>{{ $t('جاهزة للتسليم') }}</dt><dd :class="{ 't-ok': d?.counts.ready }">{{ d ? d.counts.ready : '–' }}</dd></div>
      <div><dt>{{ $t('في المعمل') }}</dt><dd>{{ d ? d.counts.lab : '–' }}</dd></div>
      <div><dt>{{ $t('متأخرة') }}</dt><dd :class="{ 't-bad': d?.counts.late }">{{ d ? d.counts.late : '–' }}</dd></div>
      <div><dt>{{ $t('كشوفات النهارده') }}</dt><dd>{{ d ? d.counts.exams : '–' }}</dd></div>
      <div v-if="can('report.view') || can('pos.sell')"><dt>{{ $t('فواتير النهارده') }}</dt><dd>{{ d ? d.counts.sales : '–' }}<span v-if="d?.counts.total" class="bh-dd2">{{ fmtMoney(d.counts.total, cur) }}</span></dd></div>
    </dl>
    <div class="vh-grid">
      <section class="panel">
        <div class="panel-head"><h2>{{ $t('جاهزة ومستنية صاحبها') }}</h2></div>
        <div class="panel-body flush">
          <UiSkeleton v-if="!d" :lines="4" style="padding:18px" />
          <p v-else-if="!d.ready.length" class="nf-none">{{ $t('مفيش نظارات جاهزة. لما النظارة تخلص، صاحبها بيجيله واتساب «نظارتك جاهزة».') }}</p>
          <ul class="tr-list">
            <li v-for="j in d?.ready || []" :key="j.id"><RouterLink :to="`/optics/${j.id}`" class="tr-row link">
              <span class="tr-main"><strong class="sm">{{ j.title || j.customer_label }}</strong><span class="caption t-3">{{ j.code }}، {{ j.customer_label }}</span></span>
              <span class="caption t-2 tr-num">{{ $t('باقي {0}', [fmtMoney(j.total - j.paid, cur)]) }}</span>
            </RouterLink></li>
          </ul>
        </div>
      </section>
      <section class="panel">
        <div class="panel-head"><h2>{{ $t('في المعمل') }}</h2><UiButton size="sm" variant="ghost" to="/optics">{{ $t('الكل') }}</UiButton></div>
        <div class="panel-body flush">
          <p v-if="d && !d.lab.length" class="nf-none">{{ $t('مفيش نظارات في المعمل.') }}</p>
          <RouterLink v-for="j in d?.lab || []" :key="j.id" :to="`/optics/${j.id}`" class="nf-row bhm-row">
            <span class="grow sm">{{ j.title || j.customer_label }}</span>
            <span class="caption t-2">{{ j.status === 'approved' ? $t('مستنية العربون') : j.stage }}</span>
            <span v-if="j.due_on" class="caption" :class="j.due_on < d.today ? 't-bad' : 't-3'">{{ dayText(j.due_on) }}</span>
          </RouterLink>
        </div>
      </section>
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiButton, UiSkeleton, fmtMoney, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, me } from '../session';
import { dayText } from '../bookings';
import '../nursery.css';
import '../day.css';
import '../trades.css';

/** The optics shop's day: glasses ready for their owners, glasses at the lab (late ones in red), tests done today. */
const d = ref<any>(null);
const cur = computed(() => me.value?.tenant.currency || 'EGP');
async function load() { try { d.value = await api.get('/api/v1/optics/today'); } catch (e) { if (!d.value) toast.error(errText(e)); } }
let poll: any = null;
onMounted(() => { load(); poll = setInterval(load, 60000); });
onBeforeUnmount(() => clearInterval(poll));
</script>
<style>
.bh-dd2{display:block;font-size:var(--fs-sm);font-weight:400;color:var(--ink-2)}
.bhm-row{color:inherit;text-decoration:none}
.bhm-row:hover{background:var(--tile-2)}
</style>
