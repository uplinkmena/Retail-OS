<template>
  <div class="stack lg">
    <h1 class="sh-h1">{{ shop?.name }}</h1>
    <div class="se-tabs">
      <button type="button" class="bk-chip" :class="{ on: tab === 'prices' }" @click="tab = 'prices'">{{ $t('الأسعار') }}</button>
      <button v-if="d?.settings.home_pickup" type="button" class="bk-chip" :class="{ on: tab === 'pickup' }" @click="tab = 'pickup'">{{ $t('استلام من البيت') }}</button>
      <button type="button" class="bk-chip" :class="{ on: tab === 'mine' }" @click="tab = 'mine'">{{ $t('هدومي') }}</button>
    </div>

    <UiSkeleton v-if="!d" :lines="6" />
    <template v-else-if="tab === 'prices'">
      <p class="caption t-2" style="margin:0">{{ $t('العادي بيجهز في {0} ساعة، والمستعجل في {1} ساعة (+{2}%).', [d.settings.normal_hours, d.settings.express_hours, d.settings.express_pct]) }}</p>
      <section v-for="g in groups" :key="g.name" class="sh-card stack">
        <strong class="sm">{{ g.name }}</strong>
        <div v-for="it in g.items" :key="it.id" class="sl-row">
          <span class="grow sm">{{ it.name }}<span v-if="it.unit !== 'piece'" class="t-3"> ({{ $t('بالـ{0}', [UNIT()[it.unit]]) }})</span></span>
          <span class="sl-prices"><span v-for="s in d.services.filter((x: any) => it.prices[x.key] != null)" :key="s.key" class="caption"><span class="t-3">{{ SERVICE()[s.key] }}</span> <strong class="num">{{ fmtNum(it.prices[s.key]) }}</strong></span></span>
        </div>
      </section>
      <section v-if="d.plans.length" class="sh-card stack">
        <strong class="sm">{{ $t('اشتراكات') }}</strong>
        <div v-for="p in d.plans" :key="p.id" class="sl-row"><span class="grow sm">{{ p.name }} <span class="t-3">· {{ $t('{0} قطعة في {1} يوم', [p.pieces, p.days]) }}</span></span><strong class="num sm">{{ fmtMoney(p.price, cur) }}</strong></div>
        <span class="caption t-3">{{ $t('الاشتراك بيتشترى عندنا.') }}</span>
      </section>
    </template>

    <template v-else-if="tab === 'pickup'">
      <section class="sh-card stack">
        <span class="sm t-2">{{ $t('هنيجي ناخد الهدوم من عندك، ونعدّها ونسعّرها عندنا ونبعتلك الإيصال على واتساب.') }}</span>
        <UiField :label="$t('العنوان')" v-slot="x"><UiTextarea :id="x.id" v-model="f.address" :rows="2" /></UiField>
        <div class="sr-days">
          <UiField :label="$t('اليوم')" v-slot="x"><UiInput :id="x.id" v-model="f.day" type="date" dir="ltr" /></UiField>
          <UiField :label="$t('الساعة')" v-slot="x"><UiInput :id="x.id" v-model="f.time" type="time" dir="ltr" /></UiField>
        </div>
        <UiSwitch v-model="f.express" :label="$t('مستعجل (+{0}%)', [d.settings.express_pct])" />
        <UiField :label="$t('ملاحظات (اختياري)')" v-slot="x"><UiInput :id="x.id" v-model="f.notes" /></UiField>
        <UiButton variant="primary" icon="truck" block :disabled="f.address.trim().length < 5 || !f.day || !f.time" :loading="busy" @click="send">{{ shopper ? $t('اطلب الاستلام') : $t('سجّل دخول واطلب') }}</UiButton>
      </section>
    </template>

    <template v-else>
      <UiEmpty v-if="!shopper" icon="user" :title="$t('سجّل دخول تشوف هدومك')"><UiButton variant="primary" :to="`/s/${slug}/login?next=${encodeURIComponent(`/s/${slug}/laundry?tab=mine`)}`">{{ $t('دخول') }}</UiButton></UiEmpty>
      <UiSkeleton v-else-if="!mine" :lines="4" />
      <template v-else>
        <UiAlert v-if="mine.sub" tone="success">{{ $t('اشتراكك: باقي {0} قطعة لحد {1}', [mine.sub.pieces_left, dayText(mine.sub.ends_on)]) }}</UiAlert>
        <UiEmpty v-if="!mine.items.length" icon="shirt" :title="$t('مفيش تذاكر لسه')" />
        <div v-for="o in mine.items" :key="o.id" class="sh-card stack">
          <div class="row between"><strong class="mono ltr">{{ o.code }}</strong><UiBadge :tone="STATUS_TONE[o.status]" dot>{{ STATUS()[o.status] }}</UiBadge></div>
          <span class="sm">{{ o.status === 'request' ? $t('هنيجي نستلم {0}', [stamp(o.pickup_at)]) : $t('{0} قطعة', [o.pieces]) }}</span>
          <span v-if="o.status === 'received'" class="caption t-2">{{ $t('هتجهز {0}', [stamp(o.due_at)]) }}</span>
          <div v-if="o.status !== 'request' && o.status !== 'cancelled'" class="row between sm"><span>{{ $t('الحساب') }}</span><strong class="num">{{ fmtMoney(o.total, cur) }}</strong></div>
        </div>
      </template>
    </template>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { UiAlert, UiBadge, UiButton, UiEmpty, UiField, UiInput, UiSkeleton, UiSwitch, UiTextarea, fmtMoney, fmtNum, storeDay, toast, zonedIso } from '../../ui';
import { api, errText } from '../../api';
import { shop, shopper, slug } from '../store';
import { t } from '../../i18n';
import { dayText, stampIn } from '../../app/bookings';
import { SERVICE, STATUS, STATUS_TONE, UNIT } from '../../app/laundry';
import '../../app/bookings.css';

/** The laundry in the customer's app: the prices, a pickup from home, and where their clothes are now. */
const route = useRoute(); const router = useRouter();
const cur = computed(() => shop.value?.currency || 'EGP');
const tz = computed(() => shop.value?.timezone || 'Africa/Cairo');
const stamp = (s: any) => (s ? stampIn(s, tz.value) : '');
const tab = ref(['pickup', 'mine'].includes(String(route.query.tab)) ? String(route.query.tab) : 'prices');
const d = ref<any>(null);
const groups = computed(() => { const m = new Map<string, any[]>(); for (const i of d.value?.items || []) { const k = i.category || t('أخرى'); (m.get(k) || m.set(k, []).get(k)!).push(i); } return [...m].map(([name, items]) => ({ name, items })); });
const f = reactive({ address: '', day: '', time: '18:00', express: false, notes: '' });
const busy = ref(false);
async function send() {
  if (!shopper.value) { router.push({ path: `/s/${slug.value}/login`, query: { next: `/s/${slug.value}/laundry?tab=pickup` } }); return; }
  busy.value = true;
  try {
    const r = await api.post(`/api/v1/shop/${slug.value}/laundry/pickup`, { address: f.address.trim(), pickup_at: zonedIso(f.day, f.time, tz.value), express: f.express, notes: f.notes.trim() || null });
    toast.success(t('طلبك وصل — رقمه {0}. هنكلمك قبل ما نيجي.', [r.code])); tab.value = 'mine';
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
const mine = ref<any>(null);
async function loadMine() { if (!shopper.value) return; mine.value = null; try { mine.value = await api.get(`/api/v1/shop/${slug.value}/laundry/mine`); } catch (e) { toast.error(errText(e)); mine.value = { items: [] }; } }
watch(tab, (v) => { router.replace({ query: v === 'prices' ? {} : { tab: v } }); if (v === 'mine') loadMine(); });
onMounted(async () => {
  f.day = storeDay(tz.value, 0);
  try { d.value = await api.get(`/api/v1/shop/${slug.value}/laundry`); } catch (e) { toast.error(errText(e)); }
  if (tab.value === 'mine') loadMine();
});
</script>
<style>
.sl-row{display:flex;gap:10px;align-items:baseline;padding:6px 0;border-bottom:1px dashed var(--line);flex-wrap:wrap}
.sl-row:last-of-type{border-bottom:0}
.sl-prices{display:flex;gap:10px;flex-wrap:wrap}
.sr-days{display:grid;grid-template-columns:1fr 1fr;gap:10px}
</style>
