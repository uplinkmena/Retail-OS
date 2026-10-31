<template>
  <div class="stack lg">
    <PageHeader :title="$t('المحل النهارده')" :description="d ? dayText(d.today, true) : ''">
      <template #actions>
        <UiButton variant="outline" icon="file" to="/parts/requests">{{ $t('طلبات القطع') }}</UiButton>
        <UiButton variant="primary" icon="search" to="/parts">{{ $t('دوّر على قطعة') }}</UiButton>
      </template>
    </PageHeader>

    <dl class="vh-sum" :aria-busy="!d">
      <div><dt>{{ $t('قطع وصلت ومستنية') }}</dt><dd :class="{ 't-warn': d?.counts.arrived }">{{ d ? d.counts.arrived : '–' }}</dd></div>
      <div><dt>{{ $t('لسه ماتطلبتش من المورد') }}</dt><dd :class="{ 't-bad': d?.counts.open }">{{ d ? d.counts.open : '–' }}</dd></div>
      <div><dt>{{ $t('مستنيين المورد') }}</dt><dd>{{ d ? d.counts.ordered : '–' }}</dd></div>
      <div><dt>{{ $t('عربيات اتخدمت النهارده') }}</dt><dd>{{ d ? d.counts.cars : '–' }}</dd></div>
      <div v-if="can('report.view') || can('pos.sell')"><dt>{{ $t('فواتير النهارده') }}</dt><dd>{{ d ? d.counts.sales : '–' }}<span v-if="d?.counts.total" class="vh-dd2">{{ fmtMoney(d.counts.total, cur) }}</span></dd></div>
    </dl>

    <div class="vh-grid">
      <section class="panel">
        <div class="panel-head"><h2>{{ $t('طلبات القطع') }}</h2><UiButton size="sm" variant="ghost" to="/parts/requests">{{ $t('الكل') }}</UiButton></div>
        <div class="panel-body flush">
          <UiSkeleton v-if="!d" :lines="5" style="padding:18px" />
          <p v-else-if="!d.requests.length" class="nf-none">{{ $t('مفيش طلبات مفتوحة. لما عميل يسأل على قطعة مش عندك، سجّلها من «دوّر على قطعة».') }}</p>
          <RouterLink v-for="r in d?.requests || []" :key="r.id" :to="r.status === 'arrived' ? `/parts?request=${r.id}` : '/parts/requests'" class="nf-row bhm-row">
            <span class="grow stack" style="gap:0;min-width:0"><strong class="sm">{{ r.part_text }}</strong><span class="caption t-3">{{ [r.customer_label, r.vehicle_label].filter(Boolean).join('، ') }}</span></span>
            <span class="caption t-3">{{ ago(r.status === 'arrived' ? r.arrived_at : r.created_at) }}</span>
            <UiBadge :tone="REQ_TONE[r.status]" dot>{{ r.status === 'arrived' ? $t('سلّمها') : REQ_STATUS()[r.status] }}</UiBadge>
          </RouterLink>
        </div>
      </section>
      <aside class="stack">
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('بيتسأل عليها ومش عندنا') }}</h2></div>
          <div class="panel-body flush">
            <p v-if="d && !d.asked.length" class="nf-none">{{ $t('لما تسجّل طلبات، هتعرف هنا أنهي عربيات بيتسأل لها أكتر.') }}</p>
            <div v-for="a in d?.asked || []" :key="a.label" class="nf-row">
              <span class="grow sm">{{ a.label }}</span>
              <span class="pk-bar" aria-hidden="true"><span :style="{ inlineSize: `${(a.n / maxAsked) * 100}%` }"></span></span>
              <span class="num sm" style="min-width:24px;text-align:end">{{ a.n }}</span>
            </div>
            <p v-if="d?.asked.length" class="caption t-3" style="margin:0;padding:8px 18px 14px">{{ $t('آخر 30 يوم') }}</p>
          </div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('بتتباع كتير وقربت تخلص') }}</h2></div>
          <div class="panel-body flush">
            <p v-if="d && !d.low.length" class="nf-none">{{ $t('الرف مغطي اللي بيتباع كتير.') }}</p>
            <div v-for="x in d?.low || []" :key="x.variant_id" class="nf-row">
              <span class="grow sm">{{ x.name }}</span>
              <span class="caption t-3">{{ $t('اتباع {0}', [fmtNum(x.sold)]) }}</span>
              <span class="caption" :class="x.free > 0 ? 't-warn' : 't-bad'">{{ x.free > 0 ? $t('فاضل {0}', [fmtNum(x.free)]) : $t('خلصان') }}</span>
            </div>
          </div>
        </section>
      </aside>
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiBadge, UiButton, UiSkeleton, fmtMoney, fmtNum, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { dayText } from '../bookings';
import { REQ_STATUS, REQ_TONE } from '../parts';
import '../nursery.css';
import '../day.css';

/** The parts shop's day: parts that came and wait for their owner, parts still to order, what is asked for and not stocked, what is running out. */
const d = ref<any>(null);
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const maxAsked = computed(() => Math.max(1, ...(d.value?.asked || []).map((a: any) => a.n)));
function ago(s: string) {
  if (!s) return '';
  const days = Math.floor((Date.now() - Date.parse(s)) / 86400000);
  return days <= 0 ? t('النهارده') : days === 1 ? t('امبارح') : t('من {0} يوم', [days]);
}
async function load() { try { d.value = await api.get('/api/v1/parts/home'); } catch (e) { if (!d.value) toast.error(errText(e)); } }
let poll: any = null;
onMounted(() => { load(); poll = setInterval(load, 60000); });
onBeforeUnmount(() => clearInterval(poll));
</script>
<style>
.bhm-row{color:inherit;text-decoration:none}
.bhm-row:hover{background:var(--tile-2)}
.vh-dd2{display:block;font-size:var(--fs-sm);font-weight:400;color:var(--ink-2)}
.pk-bar{inline-size:80px;block-size:6px;border-radius:3px;background:var(--tile-2);overflow:hidden;flex:none}
.pk-bar span{display:block;block-size:100%;background:var(--ink-3);border-radius:3px}
</style>
