<template>
  <div class="stack lg">
    <PageHeader :title="greeting" :description="me?.tenant.name">
      <template #actions>
        <UiButton v-if="can('rental.book')" variant="primary" icon="plus" to="/rentals/new">{{ $t('حجز جديد') }}</UiButton>
        <UiButton icon="calendar" to="/rentals/calendar">{{ $t('جدول القطع') }}</UiButton>
      </template>
    </PageHeader>

    <div class="grid auto-4">
      <UiStat :label="$t('برّه دلوقتي')" :value="d?.totals.out_now" :hint="d ? $t('{0} قطعة عندك', [d.totals.pieces]) : ''" icon="shirt" :loading="!d" to="/rentals?status=out" />
      <UiStat :label="$t('متأخر')" :value="d?.late.length" icon="alert" :tone="d?.late.length ? 'danger' : 'neutral'" :loading="!d" to="/rentals?status=late" />
      <UiStat :label="$t('تأمين معاك')" :value="d ? fmtMoney(d.totals.security_now, cur) : undefined" :hint="$t('بيرجع لما القطع ترجع')" icon="shield" :loading="!d" />
      <UiStat :label="$t('إيجار الشهر')" :value="d ? fmtMoney(d.totals.month_value, cur) : undefined" icon="wallet" tone="success" :loading="!d" />
    </div>

    <UiAlert v-if="d?.totals.requests" tone="info">
      <router-link to="/rentals?status=request">{{ $t('{0} طلب تأجير من التطبيق مستني ردّك', [d.totals.requests]) }}</router-link>
    </UiAlert>

    <div class="rh-grid">
      <section v-for="box in boxes" :key="box.key" class="panel">
        <div class="panel-head"><h2><UiIcon :name="box.icon" :size="18" :class="box.cls" /> {{ box.title }}</h2><span class="caption t-3">{{ d ? d[box.key].length : '' }}</span></div>
        <div class="panel-body flush">
          <UiSkeleton v-if="!d" :lines="3" style="padding:18px" />
          <p v-else-if="!d[box.key].length" class="nf-none">{{ box.empty }}</p>
          <router-link v-for="o in d?.[box.key] || []" :key="o.id" :to="`/rentals/${o.id}`" class="eh-row">
            <span class="grow stack" style="gap:2px;min-width:0"><strong class="sm truncate">{{ o.customer_label }}</strong><span class="caption t-3 truncate">{{ o.items }}</span></span>
            <span class="stack" style="gap:2px;align-items:flex-end">
              <span class="caption" :class="box.key === 'late' ? 't-bad' : 't-2'">{{ box.when(o) }}</span>
              <span class="caption mono ltr t-3">{{ o.code }}</span>
            </span>
          </router-link>
        </div>
      </section>
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiAlert, UiButton, UiIcon, UiSkeleton, UiStat, fmtMoney, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { dayText, daysBetween } from '../bookings';
import '../nursery.css';
import '../bookings.css';

/** The rental shop's morning: who picks up today, who brings back today, who is late, and who comes to try on. */
const d = ref<any>(null);
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
const greeting = computed(() => {
  const h = Number(new Date().toLocaleString('en-US', { timeZone: tz.value, hour: 'numeric', hourCycle: 'h23' }));
  const parts = String(me.value?.user.name || '').trim().split(/\s+/);
  const name = parts[0]?.endsWith('.') && parts[1] ? `${parts[0]} ${parts[1]}` : parts[0] || ''; // «أ. سامح», not «أ.»
  return h < 12 ? t('صباح الخير يا {0}', [name]) : t('مساء الخير يا {0}', [name]);
});
const boxes = computed(() => [
  { key: 'pickups', title: t('استلام النهارده'), icon: 'shirt', cls: 't-brand', empty: t('مفيش حد جاي يستلم النهارده'), when: (o: any) => (o.starts_on < (d.value?.today || '') ? t('كان من {0}', [dayText(o.starts_on)]) : t('رجوع {0}', [dayText(o.ends_on)])) },
  { key: 'returns', title: t('رجوع النهارده'), icon: 'refresh', cls: 't-ok', empty: t('مفيش حاجة راجعة النهارده'), when: () => t('النهارده') },
  { key: 'late', title: t('متأخر'), icon: 'alert', cls: 't-bad', empty: t('مفيش تأخير'), when: (o: any) => t('متأخر {0} يوم', [daysBetween(o.ends_on, d.value?.today || o.ends_on)]) },
  { key: 'fittings', title: t('بروفة النهارده'), icon: 'scissors', cls: 't-2', empty: t('مفيش بروفات النهارده'), when: (o: any) => t('استلام {0}', [dayText(o.starts_on)]) },
  { key: 'soon', title: t('استلام الأيام الجاية'), icon: 'calendar', cls: 't-2', empty: t('مفيش استلام في الـ 3 أيام الجاية'), when: (o: any) => dayText(o.starts_on) },
]);
onMounted(async () => { try { d.value = await api.get('/api/v1/rental/home'); } catch (e) { toast.error(errText(e)); } });
</script>
<style>
.rh-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,340px),1fr));gap:16px;align-items:start}
.rh-grid h2{display:flex;align-items:center;gap:8px}
</style>
