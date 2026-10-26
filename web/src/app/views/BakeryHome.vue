<template>
  <div class="stack lg">
    <PageHeader :title="greeting" :description="me?.tenant.name">
      <template #actions>
        <UiButton v-if="can('production.view')" icon="layers" to="/production">{{ $t('خطة الخَبز') }}</UiButton>
        <UiButton v-if="can('pos.sell')" variant="primary" icon="cash" to="/pos">{{ $t('الكاشير') }}</UiButton>
      </template>
    </PageHeader>

    <div class="grid auto-4">
      <UiStat :label="$t('مبيعات الكاونتر النهارده')" :value="d ? fmtMoney(d.sales.total, cur) : undefined" :hint="d ? $t('{0} فاتورة', [d.sales.count]) : ''" icon="cash" tone="success" :loading="!d" />
      <UiStat :label="$t('توريد النهارده')" :value="d ? fmtMoney(d.supply.value, cur) : undefined" :hint="d ? $t('اتسلّم {0} من {1}', [d.supply.delivered, d.supply.accounts]) : ''" icon="truck" :loading="!d" to="/supply" />
      <UiStat :label="$t('طلبيات النهارده')" :value="d?.orders_today" icon="gift" :loading="!d" to="/custom-orders" />
      <UiStat :label="$t('فلوس على عملاء التوريد')" :value="d ? fmtMoney(d.owed.total, cur) : undefined" :hint="d ? $t('{0} حساب', [d.owed.accounts]) : ''" icon="wallet" :tone="d?.owed.total ? 'warning' : 'neutral'" :loading="!d" to="/supply/accounts" />
    </div>

    <div class="bh-grid">
      <section class="panel">
        <div class="panel-head"><h2>{{ $t('خطوط التوريد النهارده') }}</h2><UiButton size="sm" variant="ghost" to="/supply">{{ $t('الكشوف') }}</UiButton></div>
        <div class="panel-body flush">
          <UiSkeleton v-if="!d" :lines="3" style="padding:18px" />
          <p v-else-if="!d.routes.length" class="nf-none">{{ $t('مفيش توريد النهارده. ضيف عملاء التوريد وكمياتهم من «عملاء التوريد».') }}</p>
          <router-link v-for="r in d?.routes || []" :key="r.route" to="/supply" class="eh-row">
            <UiIcon name="truck" :size="18" class="t-brand" />
            <span class="grow stack" style="gap:2px"><strong class="sm">{{ r.route }}</strong><span class="caption t-3">{{ $t('{0} مكان · {1}', [r.count, fmtMoney(r.value, cur)]) }}</span></span>
            <UiBadge :tone="r.delivered === r.count ? 'success' : 'warning'" dot>{{ $t('{0} من {1}', [r.delivered, r.count]) }}</UiBadge>
          </router-link>
        </div>
      </section>
      <section class="panel">
        <div class="panel-head"><h2>{{ $t('يومك في المخبز') }}</h2></div>
        <div class="panel-body stack">
          <router-link v-for="s in steps" :key="s.to" :to="s.to" class="bh-step"><UiIcon :name="s.icon" :size="20" class="t-brand" /><span class="grow stack" style="gap:0"><strong class="sm">{{ s.title }}</strong><span class="caption t-3">{{ s.text }}</span></span><UiIcon name="chevron" :size="16" class="t-3 bh-go" /></router-link>
        </div>
      </section>
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiBadge, UiButton, UiIcon, UiSkeleton, UiStat, fmtMoney, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import '../nursery.css';
import '../bookings.css';

/** The bakery's morning: what the counter sold, which supply routes went out, the pre-orders due, who owes. */
const d = ref<any>(null);
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
const greeting = computed(() => {
  const h = Number(new Date().toLocaleString('en-US', { timeZone: tz.value, hour: 'numeric', hourCycle: 'h23' }));
  const parts = String(me.value?.user.name || '').trim().split(/\s+/);
  const name = parts[0]?.endsWith('.') && parts[1] ? `${parts[0]} ${parts[1]}` : parts[0] || '';
  return h < 12 ? t('صباح الخير يا {0}', [name]) : t('مساء الخير يا {0}', [name]);
});
const steps = computed(() => [
  { to: '/production', icon: 'layers', title: t('1. خطة الخَبز'), text: t('الكميات المقترحة من البيع العادي والطلبيات والتوريد.') },
  { to: '/supply', icon: 'truck', title: t('2. كشوف التوريد'), text: t('سلّم كل مكان كشفه، وسجّل البايت اللي رجع من امبارح.') },
  { to: '/custom-orders', icon: 'gift', title: t('3. الطلبيات'), text: t('كحك وبسكويت وتورت بميعاد وعربون.') },
  { to: '/production', icon: 'trash', title: t('4. الهالك آخر اليوم'), text: t('اللي فضل ومش هيعيش لبكرة، بضغطة.') },
]);
onMounted(async () => { try { d.value = await api.get('/api/v1/bakery/home'); } catch (e) { toast.error(errText(e)); } });
</script>
<style>
.bh-grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:16px;align-items:start}
.bh-step{display:flex;gap:12px;align-items:center;padding:12px;border-radius:var(--r-2);border:1px solid var(--line);color:var(--ink);text-decoration:none!important}
.bh-step:hover{border-color:var(--brand)}
[dir=rtl] .bh-go{transform:scaleX(-1)}
@media (max-width:900px){.bh-grid{grid-template-columns:1fr}}
</style>
