<template>
  <div class="stack lg">
    <PageHeader :title="greeting" :description="me?.tenant.name">
      <template #actions>
        <UiButton v-if="can('pos.sell')" icon="cash" to="/pos">{{ $t('الكاشير (جاهز)') }}</UiButton>
        <UiButton v-if="can('perfume.mix')" variant="primary" icon="sparkle" to="/perfume">{{ $t('تركيبة جديدة') }}</UiButton>
      </template>
    </PageHeader>
    <div class="grid auto-4">
      <UiStat :label="$t('تركيبات النهارده')" :value="d?.mixes" icon="sparkle" :loading="!d" to="/perfume" />
      <UiStat :label="$t('بيع التركيب النهارده')" :value="d ? fmtMoney(d.revenue, cur) : undefined" icon="cash" tone="success" :loading="!d" />
      <UiStat :label="$t('مكسب التركيب النهارده')" :value="d ? fmtMoney(d.profit, cur) : undefined" :hint="$t('بعد الزيت والكحول والإزازة')" icon="wallet" :loading="!d" />
      <UiStat :label="$t('طلبات من التطبيق')" :value="d?.requests" icon="message" :tone="d?.requests ? 'warning' : 'neutral'" :loading="!d" to="/perfume" />
    </div>
    <div class="lh-grid">
      <section class="panel">
        <div class="panel-head"><h2>{{ $t('الأكثر طلبًا (30 يوم)') }}</h2></div>
        <div class="panel-body flush">
          <UiSkeleton v-if="!d" :lines="3" style="padding:18px" />
          <p v-else-if="!d.top.length" class="nf-none">{{ $t('لسه مفيش تركيبات') }}</p>
          <div v-for="(x, i) in d?.top || []" :key="x.name" class="nf-row"><span class="num caption t-3">{{ i + 1 }}</span><strong class="grow sm">{{ x.name }}</strong><span class="caption t-3">{{ $t('{0} مرة', [x.n]) }}</span><span class="num sm">{{ fmtMoney(x.revenue, cur) }}</span></div>
        </div>
      </section>
      <section class="panel">
        <div class="panel-head"><h2><UiIcon name="alert" :size="18" class="t-bad" /> {{ $t('زيوت قربت تخلص') }}</h2><UiButton size="sm" variant="ghost" to="/perfume/setup">{{ $t('الروايح') }}</UiButton></div>
        <div class="panel-body flush">
          <p v-if="d && !d.low.length" class="nf-none">{{ $t('كل الزيوت كفاية') }}</p>
          <div v-for="x in d?.low || []" :key="x.id" class="nf-row"><strong class="grow sm">{{ x.name }}</strong><span class="num sm t-bad">{{ fmtNum(x.oil_ml, 0) }} {{ $t('مل') }}</span></div>
        </div>
      </section>
      <section class="panel">
        <div class="panel-head"><h2>{{ $t('آخر التركيبات') }}</h2></div>
        <div class="panel-body flush">
          <p v-if="d && !d.recent.length" class="nf-none">{{ $t('لسه مفيش تركيبات') }}</p>
          <div v-for="x in d?.recent || []" :key="x.id" class="nf-row"><span class="grow stack" style="gap:0"><strong class="sm">{{ x.scent_name }} · {{ x.size_ml }} {{ $t('مل') }} · {{ x.level_name }}</strong><span class="caption t-3">{{ x.customer_label || $t('عميل') }} · {{ stamp(x.created_at) }}</span></span><span class="num sm">{{ fmtMoney(x.price, cur) }}</span></div>
        </div>
      </section>
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiButton, UiIcon, UiSkeleton, UiStat, fmtMoney, fmtNum, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { stampIn } from '../bookings';
import '../nursery.css';

/** The perfume shop's day: mixes made, what they earned after their ingredients, the favourites, the oils running low. */
const d = ref<any>(null);
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
const stamp = (s: any) => stampIn(s, tz.value);
const greeting = computed(() => {
  const h = Number(new Date().toLocaleString('en-US', { timeZone: tz.value, hour: 'numeric', hourCycle: 'h23' }));
  const parts = String(me.value?.user.name || '').trim().split(/\s+/);
  const name = parts[0]?.endsWith('.') && parts[1] ? `${parts[0]} ${parts[1]}` : parts[0] || '';
  return h < 12 ? t('صباح الخير يا {0}', [name]) : t('مساء الخير يا {0}', [name]);
});
onMounted(async () => { try { d.value = await api.get('/api/v1/perfume/home'); } catch (e) { toast.error(errText(e)); } });
</script>
<style>
.lh-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,360px),1fr));gap:16px;align-items:start}
.lh-grid h2{display:flex;align-items:center;gap:8px}
</style>
