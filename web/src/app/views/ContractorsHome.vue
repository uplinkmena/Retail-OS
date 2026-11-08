<template>
  <div class="stack lg">
    <PageHeader :title="timber ? $t('الشركة النهارده') : $t('المعرض النهارده')" :description="d ? dayText(d.today, true) : ''">
      <template #actions>
        <UiButton v-if="timber && can('timber.cut')" variant="outline" icon="cut" to="/timber">{{ $t('قايمة تقطيع') }}</UiButton>
        <UiButton v-if="can('trip.manage')" variant="outline" icon="truck" to="/trips?new=1">{{ $t('نقلة جديدة') }}</UiButton>
        <UiButton v-if="can('quote.manage')" variant="primary" icon="file" to="/quotes/new">{{ $t('عرض سعر جديد') }}</UiButton>
      </template>
    </PageHeader>

    <UiEmpty v-if="d && !d.products" :icon="timber ? 'tree' : 'brick'" :title="$t('ابدأ بقايمة الأصناف')" :text="timber ? $t('ضيف أنواع الخشب والألواح بوحداتها: الخشب بالمتر المكعب والألواح باللوح.') : $t('ضيف الأسمنت والحديد والطوب والسيراميك والمواسير بوحداتها: بالشكارة والطن والمتر والكرتونة.')">
      <UiButton variant="primary" icon="plus" to="/contractors/setup">{{ $t('ابدأ بقايمة جاهزة') }}</UiButton>
    </UiEmpty>

    <dl class="vh-sum" :aria-busy="!d">
      <div><dt>{{ $t('فواتير النهارده') }}</dt><dd>{{ d ? d.counts.sales : '–' }}<span v-if="d?.counts.total" class="bh-dd2">{{ fmtMoney(d.counts.total, cur) }}</span></dd></div>
      <div><dt>{{ $t('عروض أسعار مستنية') }}</dt><dd>{{ d ? d.counts.open_quotes : '–' }}<span v-if="d?.counts.quotes_value" class="bh-dd2">{{ fmtMoney(d.counts.quotes_value, cur) }}</span></dd></div>
      <div><dt>{{ $t('نقلات النهارده') }}</dt><dd :class="{ 't-warn': d?.counts.trips_today }">{{ d ? d.counts.trips_today : '–' }}</dd></div>
      <div v-if="can('customer.credit')"><dt>{{ $t('فلوس برة عند المقاولين') }}</dt><dd>{{ d ? fmtMoney(d.counts.owing, cur) : '–' }}</dd></div>
      <div><dt>{{ $t('مواقع شغالة') }}</dt><dd>{{ d ? d.counts.sites : '–' }}</dd></div>
    </dl>

    <div class="vh-grid">
      <div class="stack">
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('عروض الأسعار المفتوحة') }}</h2><UiButton size="sm" variant="ghost" to="/quotes">{{ $t('الكل') }}</UiButton></div>
          <div class="panel-body flush">
            <UiSkeleton v-if="!d" :lines="4" style="padding:18px" />
            <p v-else-if="!d.quotes.length" class="nf-none">{{ $t('لما مقاول يسأل على أسعار، اعمله عرض سعر يتطبع ويتبعت واتساب، ولما يوافق يتحوّل فاتورة بضغطة.') }}</p>
            <ul class="tr-list">
              <li v-for="q in d?.quotes || []" :key="q.id"><RouterLink :to="`/quotes/${q.id}`" class="tr-row link">
                <span class="tr-main"><strong class="sm">{{ q.customer_label }}</strong><span class="caption t-3">{{ q.code }}، {{ $t('{0} صنف', [q.lines.length]) }}<template v-if="q.valid_until">، {{ $t('ساري لحد {0}', [dayText(q.valid_until)]) }}</template></span></span>
                <UiBadge :tone="QUOTE_TONE[q.status]" dot>{{ QUOTE_STATUS()[q.status] }}</UiBadge>
                <span class="sm tr-num"><b>{{ fmtMoney(q.total, cur) }}</b></span>
              </RouterLink></li>
            </ul>
          </div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('النقلات') }}</h2><UiButton size="sm" variant="ghost" to="/trips">{{ $t('الكل') }}</UiButton></div>
          <div class="panel-body flush">
            <p v-if="d && !d.trips.length" class="nf-none">{{ $t('مفيش نقلات متجهزة. النقلة بتطلع البضاعة للموقع بالعربية والسواق، وبترجع باسم اللي استلم.') }}</p>
            <ul class="tr-list">
              <li v-for="x in d?.trips || []" :key="x.id" class="tr-row">
                <span class="tr-main"><strong class="sm">{{ x.site_name || x.customer_label }}</strong><span class="caption t-3">{{ x.code }}<template v-if="x.scheduled_at">، {{ fmtDate(x.scheduled_at, true) }}</template><template v-if="x.driver">، {{ x.driver }}</template></span></span>
                <UiBadge :tone="TRIP_TONE[x.status]" dot>{{ TRIP_STATUS()[x.status] }}</UiBadge>
              </li>
            </ul>
          </div>
        </section>
      </div>
      <aside class="stack">
        <section v-if="can('customer.credit')" class="panel">
          <div class="panel-head"><h2>{{ $t('أكتر مقاولين عليهم فلوس') }}</h2><UiButton size="sm" variant="ghost" to="/contractors">{{ $t('المقاولين') }}</UiButton></div>
          <div class="panel-body flush">
            <p v-if="d && !d.owing.length" class="nf-none">{{ $t('مفيش حد عليه فلوس.') }}</p>
            <RouterLink v-for="o in d?.owing || []" :key="o.id" :to="`/contractors/${o.id}`" class="nf-row bhm-row"><span class="grow sm">{{ o.name }}</span><span class="sm tr-num t-bad">{{ fmtMoney(o.balance, cur) }}</span></RouterLink>
          </div>
        </section>
      </aside>
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiBadge, UiButton, UiEmpty, UiSkeleton, fmtDate, fmtMoney, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, hasModule, me } from '../session';
import { dayText } from '../bookings';
import { QUOTE_STATUS, QUOTE_TONE, TRIP_STATUS, TRIP_TONE } from '../contractors';
import '../nursery.css';
import '../day.css';
import '../trades.css';

/** A building materials store's or a timber yard's day: open quotes, trips to sites, who owes the most. */
const d = ref<any>(null);
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const timber = computed(() => hasModule('timber'));
async function load() { try { d.value = await api.get('/api/v1/contractors/today'); } catch (e) { if (!d.value) toast.error(errText(e)); } }
let poll: any = null;
onMounted(() => { load(); poll = setInterval(load, 60000); });
onBeforeUnmount(() => clearInterval(poll));
</script>
<style>
.bh-dd2{display:block;font-size:var(--fs-sm);font-weight:400;color:var(--ink-2)}
.bhm-row{color:inherit;text-decoration:none}
.bhm-row:hover{background:var(--tile-2)}
</style>
