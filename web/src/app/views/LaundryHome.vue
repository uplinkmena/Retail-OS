<template>
  <div class="stack lg">
    <PageHeader :title="greeting" :description="me?.tenant.name">
      <template #actions>
        <UiButton icon="refresh" to="/laundry/work">{{ $t('الشغل') }}</UiButton>
        <UiButton v-if="can('laundry.counter')" variant="primary" icon="plus" to="/laundry/new">{{ $t('استلام جديد') }}</UiButton>
      </template>
    </PageHeader>

    <!-- one box finds any ticket: its number, a piece's tag, a phone or a name -->
    <form class="lh-find" @submit.prevent="find">
      <UiInput v-model="q" icon="search" :placeholder="$t('رقم التذكرة أو التيكت أو الموبايل')" :aria-label="$t('بحث')" />
      <UiButton type="submit" :disabled="!q.trim()">{{ $t('دوّر') }}</UiButton>
    </form>

    <div class="grid auto-4">
      <UiStat :label="$t('في الشغل')" :value="d?.totals.in_work" :hint="d ? $t('استلمنا النهارده {0}', [d.totals.received_today]) : ''" icon="refresh" :loading="!d" to="/laundry?status=received" />
      <UiStat :label="$t('جاهزة ومستنية')" :value="d?.totals.ready" icon="check" tone="success" :loading="!d" to="/laundry?status=ready" />
      <UiStat :label="$t('متأخرة')" :value="d?.totals.late" icon="alert" :tone="d?.totals.late ? 'danger' : 'neutral'" :loading="!d" to="/laundry?status=late" />
      <UiStat :label="$t('اتحصّل النهارده')" :value="d ? fmtMoney(d.totals.collected_today, cur) : undefined" icon="wallet" :loading="!d" />
    </div>

    <div class="lh-stages">
      <router-link v-for="s in ['received', 'washing', 'ironing', 'ready']" :key="s" to="/laundry/work" class="lh-stage" :class="s">
        <strong class="num">{{ d?.stages[s] || 0 }}</strong><span class="sm">{{ STAGE()[s] }}</span>
      </router-link>
    </div>

    <div class="lh-grid">
      <section v-for="box in boxes" :key="box.key" class="panel">
        <div class="panel-head"><h2><UiIcon :name="box.icon" :size="18" :class="box.cls" /> {{ box.title }}</h2><span class="caption t-3">{{ d ? d[box.key].length : '' }}</span></div>
        <div class="panel-body flush">
          <UiSkeleton v-if="!d" :lines="3" style="padding:18px" />
          <p v-else-if="!d[box.key].length" class="nf-none">{{ box.empty }}</p>
          <router-link v-for="o in d?.[box.key] || []" :key="o.id" :to="`/laundry/${o.id}`" class="eh-row">
            <span class="grow stack" style="gap:2px;min-width:0">
              <strong class="sm truncate">{{ o.customer_label }} <UiBadge v-if="o.express" tone="danger">{{ $t('مستعجل') }}</UiBadge></strong>
              <span class="caption t-3 truncate"><span class="mono ltr">{{ o.code }}</span> · {{ o.status === 'request' ? (o.address || '') : $t('{0} قطعة', [o.pieces]) }}<template v-if="o.rack"> · {{ $t('رف {0}', [o.rack]) }}</template></span>
            </span>
            <span class="caption" :class="box.key === 'late' ? 't-bad' : 't-2'">{{ box.when(o) }}</span>
          </router-link>
        </div>
      </section>
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiBadge, UiButton, UiIcon, UiInput, UiSkeleton, UiStat, fmtMoney, fmtRel, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { stampIn, timeIn } from '../bookings';
import { STAGE } from '../laundry';
import '../nursery.css';
import '../bookings.css';

/** The laundry's day: what is in the work, what is ready and waiting, what is late, and who asked for a pickup. */
const router = useRouter();
const d = ref<any>(null); const q = ref('');
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
const greeting = computed(() => {
  const h = Number(new Date().toLocaleString('en-US', { timeZone: tz.value, hour: 'numeric', hourCycle: 'h23' }));
  const parts = String(me.value?.user.name || '').trim().split(/\s+/);
  const name = parts[0]?.endsWith('.') && parts[1] ? `${parts[0]} ${parts[1]}` : parts[0] || ''; // «أ. سامح», not «أ.»
  return h < 12 ? t('صباح الخير يا {0}', [name]) : t('مساء الخير يا {0}', [name]);
});
const boxes = computed(() => [
  { key: 'late', title: t('متأخرة'), icon: 'alert', cls: 't-bad', empty: t('مفيش حاجة متأخرة'), when: (o: any) => t('كانت {0}', [stampIn(o.due_at, tz.value)]) },
  { key: 'due_today', title: t('لازم تجهز النهارده'), icon: 'clock', cls: 't-2', empty: t('مفيش حاجة ميعادها النهارده'), when: (o: any) => timeIn(o.due_at, tz.value) },
  { key: 'waiting', title: t('جاهزة ومستنية العميل'), icon: 'check', cls: 't-ok', empty: t('مفيش حاجة جاهزة مستنية'), when: (o: any) => t('جاهزة {0}', [fmtRel(o.ready_at)]) },
  { key: 'requests', title: t('طلبات استلام من البيت'), icon: 'truck', cls: 't-brand', empty: t('مفيش طلبات'), when: (o: any) => (o.pickup_at ? stampIn(o.pickup_at, tz.value) : '') },
  { key: 'deliveries', title: t('توصيل للبيت'), icon: 'truck', cls: 't-2', empty: t('مفيش توصيل'), when: () => t('جاهزة') },
]);
async function find() {
  try {
    const r = await api.get(`/api/v1/laundry/orders${qs({ status: 'all', q: q.value.trim() })}`);
    if (r.items.length === 1) router.push(`/laundry/${r.items[0].id}`);
    else router.push({ path: '/laundry', query: { status: 'all', q: q.value.trim() } });
  } catch (e) { toast.error(errText(e)); }
}
onMounted(async () => { try { d.value = await api.get('/api/v1/laundry/home'); } catch (e) { toast.error(errText(e)); } });
</script>
<style>
.lh-find{display:flex;gap:8px;max-width:560px}
.lh-find .ui-input-wrap{flex:1}
.lh-stages{display:grid;grid-template-columns:repeat(4,1fr);gap:10px}
.lh-stage{display:flex;flex-direction:column;align-items:center;gap:2px;padding:14px;border-radius:var(--r-3);border:1px solid var(--line);background:var(--tile);color:var(--ink);text-decoration:none!important}
.lh-stage strong{font-size:26px}
.lh-stage.washing{border-top:3px solid var(--info,#3D8BFF)} .lh-stage.ironing{border-top:3px solid var(--warn)} .lh-stage.ready{border-top:3px solid var(--ok)} .lh-stage.received{border-top:3px solid var(--line-strong)}
.lh-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,360px),1fr));gap:16px;align-items:start}
.lh-grid h2{display:flex;align-items:center;gap:8px}
@media (max-width:560px){.lh-stages{grid-template-columns:repeat(2,1fr)}}
</style>
