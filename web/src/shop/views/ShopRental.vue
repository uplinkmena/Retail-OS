<template>
  <div class="stack lg">
    <h1 class="sh-h1">{{ $t('أجّر') }}</h1>
    <div class="se-tabs">
      <button type="button" class="bk-chip" :class="{ on: tab === 'shop' }" @click="tab = 'shop'">{{ $t('القطع') }}</button>
      <button type="button" class="bk-chip" :class="{ on: tab === 'mine' }" @click="tab = 'mine'">{{ $t('حجوزاتي') }}</button>
    </div>

    <template v-if="tab === 'shop'">
      <section class="sh-card stack">
        <div class="sr-days">
          <UiField :label="$t('هتستلم يوم')" v-slot="x"><UiInput :id="x.id" v-model="from" type="date" dir="ltr" /></UiField>
          <UiField :label="$t('هترجّع يوم')" v-slot="x"><UiInput :id="x.id" v-model="to" type="date" dir="ltr" /></UiField>
        </div>
        <span v-if="d" class="caption t-2">{{ $t('اللي فاضي من {0} لـ {1}', [dayText(d.from, true), dayText(d.to, true)]) }}</span>
      </section>

      <div v-if="cats.length > 1" class="se-tabs" style="overflow-x:auto">
        <button type="button" class="bk-chip" :class="{ on: !cat }" @click="cat = ''">{{ $t('الكل') }}</button>
        <button v-for="c in cats" :key="c" type="button" class="bk-chip" :class="{ on: cat === c }" @click="cat = c">{{ c }}</button>
      </div>

      <UiSkeleton v-if="!d" :lines="6" />
      <UiEmpty v-else-if="!items.length" icon="shirt" :title="$t('مفيش قطع هنا')" />
      <div v-else class="sr-grid">
        <article v-for="i in items" :key="i.id" class="sr-card" :class="{ gone: !i.free }">
          <img v-if="i.photo_url" :src="i.photo_url" alt="" class="sr-photo" loading="lazy" />
          <div v-else class="sr-photo sr-ph"><UiIcon name="shirt" :size="26" /></div>
          <div class="stack sm-gap" style="padding:10px">
            <strong class="sm">{{ i.name }}</strong>
            <span class="sm num">{{ i.pricing === 'per_day' ? $t('{0} لليوم', [fmtMoney(i.price, cur)]) : fmtMoney(i.price, cur) }}</span>
            <span v-if="!i.free" class="caption t-bad">{{ $t('مش فاضي في الأيام دي') }}</span>
            <div v-else-if="i.sizes.length" class="row" style="gap:4px;flex-wrap:wrap"><span v-for="z in i.sizes" :key="z" class="sr-size">{{ z }}</span></div>
            <UiButton v-if="i.free" size="sm" variant="primary" block @click="open(i)">{{ $t('اطلبه') }}</UiButton>
          </div>
        </article>
      </div>
    </template>

    <template v-else>
      <UiEmpty v-if="!shopper" icon="user" :title="$t('سجّل دخول تشوف حجوزاتك')"><UiButton variant="primary" :to="`/s/${slug}/login?next=${encodeURIComponent(`/s/${slug}/rental?tab=mine`)}`">{{ $t('دخول') }}</UiButton></UiEmpty>
      <UiSkeleton v-else-if="!mine" :lines="4" />
      <UiEmpty v-else-if="!mine.length" icon="shirt" :title="$t('مفيش حجوزات لسه')" />
      <div v-for="o in mine || []" :key="o.id" class="sh-card stack">
        <div class="row between"><strong class="mono ltr">{{ o.code }}</strong><UiBadge :tone="RENTAL_TONE[o.status]" dot>{{ RENTAL_STATUS()[o.status] }}</UiBadge></div>
        <span class="sm">{{ o.items }}</span>
        <span class="caption t-2">{{ $t('من {0} لـ {1}', [dayText(o.starts_on, true), dayText(o.ends_on, true)]) }}</span>
        <div v-if="o.status !== 'request' && o.status !== 'cancelled'" class="row between sm"><span>{{ $t('الإيجار') }}</span><strong class="num">{{ fmtMoney(o.total, cur) }}</strong></div>
      </div>
    </template>

    <!-- the request -->
    <UiModal :open="!!pick" :title="pick?.name || ''" size="sm" @close="pick = null">
      <div v-if="pick" class="stack">
        <img v-if="pick.photo_url" :src="pick.photo_url" alt="" class="sr-big" />
        <p v-if="pick.description" class="sm t-2" style="margin:0;white-space:pre-wrap">{{ pick.description }}</p>
        <div v-if="pick.sizes.length" class="stack sm-gap">
          <span class="label">{{ $t('المقاس') }}</span>
          <div class="row" style="gap:6px;flex-wrap:wrap"><button v-for="z in pick.sizes" :key="z" type="button" class="bk-chip" :class="{ on: size === z }" @click="size = z">{{ z }}</button></div>
        </div>
        <dl class="kv">
          <dt>{{ $t('الأيام') }}</dt><dd>{{ dayText(d.from) }} → {{ dayText(d.to) }}</dd>
          <dt>{{ $t('الإيجار') }}</dt><dd class="num">{{ fmtMoney(pick.pricing === 'per_day' ? pick.price * Math.max(1, daysBetween(d.from, d.to)) : pick.price, cur) }}</dd>
          <dt v-if="pick.security">{{ $t('تأمين بيرجع') }}</dt><dd v-if="pick.security" class="num">{{ fmtMoney(pick.security, cur) }}</dd>
        </dl>
        <UiField :label="$t('ملاحظات (اختياري)')" v-slot="x"><UiTextarea :id="x.id" v-model="notes" :rows="2" /></UiField>
        <p class="caption t-3" style="margin:0">{{ $t('ده طلب — المحل هيكلمك يأكد ويحدد ميعاد البروفة.') }}</p>
      </div>
      <template #footer>
        <UiButton variant="primary" icon="send" :disabled="!!pick?.sizes.length && !size" :loading="busy" @click="send">{{ shopper ? $t('ابعت الطلب') : $t('سجّل دخول وابعت') }}</UiButton>
      </template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { UiBadge, UiButton, UiEmpty, UiField, UiIcon, UiInput, UiModal, UiSkeleton, UiTextarea, fmtMoney, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { shop, shopper, slug } from '../store';
import { t } from '../../i18n';
import { RENTAL_STATUS, RENTAL_TONE, dayText, daysBetween } from '../../app/bookings';
import '../../app/bookings.css';

/** The rental shop in the customer's app: pick the days, see what is free in which size, ask for it. */
const route = useRoute(); const router = useRouter();
const cur = computed(() => shop.value?.currency || 'EGP');
const tab = ref(route.query.tab === 'mine' ? 'mine' : 'shop');
const from = ref(String(route.query.from || '')); const to = ref(String(route.query.to || ''));
const d = ref<any>(null); const cat = ref('');
const cats = computed<string[]>(() => [...new Set<string>((d.value?.items || []).map((i: any) => i.category).filter(Boolean))]);
const items = computed(() => (d.value?.items || []).filter((i: any) => !cat.value || i.category === cat.value));
let seq = 0;
async function load() {
  const my = ++seq;
  try {
    const r = await api.get(`/api/v1/shop/${slug.value}/rental${qs({ from: from.value || undefined, to: to.value || undefined })}`);
    if (my !== seq) return;
    d.value = r; from.value = r.from; to.value = r.to;
  } catch (e) { toast.error(errText(e)); }
}
watch([from, to], ([a, b]) => { if (d.value && (a !== d.value.from || b !== d.value.to) && a && b) load(); });

const pick = ref<any>(null); const size = ref(''); const notes = ref(''); const busy = ref(false);
function open(i: any) { pick.value = i; size.value = i.sizes.length === 1 ? i.sizes[0] : ''; notes.value = ''; }
async function send() {
  if (!shopper.value) { router.push({ path: `/s/${slug.value}/login`, query: { next: `${route.path}?from=${d.value.from}&to=${d.value.to}` } }); return; }
  busy.value = true;
  try {
    const r = await api.post(`/api/v1/shop/${slug.value}/rental/request`, { item_id: pick.value.id, size: size.value || null, starts_on: d.value.from, ends_on: d.value.to, notes: notes.value.trim() || null });
    toast.success(t('طلبك وصل — رقمه {0}. هنكلمك قريب.', [r.code])); pick.value = null; tab.value = 'mine';
  } catch (e) { toast.error(errText(e)); await load(); } finally { busy.value = false; }
}

const mine = ref<any[] | null>(null);
async function loadMine() { if (!shopper.value) return; mine.value = null; try { mine.value = (await api.get(`/api/v1/shop/${slug.value}/rental/mine`)).items; } catch (e) { toast.error(errText(e)); mine.value = []; } }
watch(tab, (v) => { router.replace({ query: v === 'mine' ? { tab: 'mine' } : {} }); if (v === 'mine') loadMine(); });
onMounted(() => { load(); if (tab.value === 'mine') loadMine(); });
</script>
<style>
.sr-days{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.sr-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px}
.sr-card{background:var(--tile);border:1px solid var(--line);border-radius:var(--r-3);overflow:hidden;display:flex;flex-direction:column}
.sr-card.gone{opacity:.6}
.sr-photo{width:100%;aspect-ratio:3/4;object-fit:cover;display:block}
.sr-ph{display:grid;place-items:center;background:var(--tile-2);color:var(--ink-3)}
.sr-size{font-size:12px;padding:1px 8px;border-radius:99px;border:1px solid var(--line-strong)}
.sr-big{width:100%;max-height:320px;object-fit:cover;border-radius:var(--r-3)}
</style>
