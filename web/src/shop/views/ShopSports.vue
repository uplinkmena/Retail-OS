<template>
  <div class="stack lg">
    <h1 class="sh-h1">{{ $t('الملاعب والحصص') }}</h1>
    <div class="ssp-tabs">
      <button v-if="d?.facilities.length" type="button" class="dk-chip" :class="{ on: tab === 'pitch' }" @click="tab = 'pitch'">{{ $t('احجز ملعب') }}</button>
      <button v-if="d?.classes.length" type="button" class="dk-chip" :class="{ on: tab === 'class' }" @click="tab = 'class'">{{ $t('الحصص') }}</button>
      <button type="button" class="dk-chip" :class="{ on: tab === 'mine' }" @click="tab = 'mine'">{{ $t('كارنيهي وحجوزاتي') }}</button>
    </div>

    <UiSkeleton v-if="loading" :lines="6" />
    <template v-else-if="d">
      <!-- a pitch -->
      <template v-if="tab === 'pitch'">
        <section class="sh-card stack">
          <span class="label">{{ $t('الملعب') }}</span>
          <div class="ssp-list">
            <button v-for="f in d.facilities" :key="f.id" type="button" class="ssp-fac" :class="{ on: facilityId === f.id }" @click="facilityId = f.id">
              <span class="grow stack" style="gap:0;min-width:0"><strong class="sm truncate">{{ f.name }}</strong><span class="caption t-3">{{ f.sport || '' }}</span></span>
              <span class="caption num">{{ $t('{0} / ساعة', [fmtMoney(f.price_day, currency)]) }}</span>
            </button>
          </div>
        </section>
        <section v-if="facilityId" class="sh-card stack">
          <div class="ssp-days">
            <button v-for="x in strip" :key="x.day" type="button" class="dk-chip" :class="{ on: x.day === day }" @click="day = x.day">{{ x.label }}</button>
          </div>
          <UiSkeleton v-if="slotsBusy" :lines="2" />
          <p v-else-if="!freeSlots.length" class="caption t-3">{{ $t('مفيش مواعيد فاضية في اليوم ده. جرّب يوم تاني.') }}</p>
          <div v-else class="ssp-slots">
            <button v-for="s in slots" :key="s.starts_at" type="button" class="ssp-slot" :class="{ on: picked === s.starts_at, taken: !s.free }" :disabled="!s.free || s.past" @click="picked = s.starts_at">
              <strong class="num">{{ fmtStore(s.starts_at, tz, false) }}</strong><span class="caption num">{{ s.free ? fmtMoney(s.price, currency) : $t('محجوز') }}</span>
            </button>
          </div>
          <template v-if="picked">
            <div class="row between sm"><span>{{ fmtStore(picked, tz) }}</span><strong class="num">{{ fmtMoney(pickedPrice, currency) }}</strong></div>
            <p v-if="facility?.deposit" class="caption t-3">{{ $t('ممكن المكان يطلب عربون {0} لتأكيد الحجز.', [fmtMoney(facility.deposit, currency)]) }}</p>
            <UiButton variant="primary" icon="check" :loading="busy === 'pitch'" block @click="bookPitch">{{ shopper ? $t('احجز') : $t('سجّل دخول واحجز') }}</UiButton>
          </template>
        </section>
      </template>

      <!-- a class -->
      <template v-else-if="tab === 'class'">
        <p class="caption t-3">{{ $t('الحجز للمشتركين — الحصة بتتخصم من اشتراكك لما تحضر.') }}</p>
        <section v-for="g in classDays" :key="g.day" class="stack" style="gap:8px">
          <h2 class="sh-h2">{{ g.label }}</h2>
          <div v-for="c in g.items" :key="c.id" class="sh-card ssp-class" :style="c.color ? { '--sc': c.color } : {}">
            <div class="grow stack" style="gap:2px;min-width:0">
              <span class="sm"><strong class="num">{{ fmtStore(c.starts_at, tz, false) }}</strong> · <strong>{{ c.name }}</strong></span>
              <span class="caption t-3">{{ c.sport }}<template v-if="c.trainer"> · {{ c.trainer }}</template><template v-if="c.age_note"> · {{ c.age_note }}</template></span>
              <span class="caption" :class="{ 't-bad': c.left === 0 }">{{ c.status === 'cancelled' ? $t('اتلغت') : c.left === 0 ? $t('كاملة') : $t('فاضل {0} مكان', [c.left]) }}</span>
            </div>
            <UiButton v-if="c.mine === 'booked'" size="sm" variant="ghost" :loading="busy === c.id" @click="unbookClass(c)">{{ $t('إلغاء') }}</UiButton>
            <UiBadge v-else-if="c.mine === 'attended'" tone="success">{{ $t('حضرت') }}</UiBadge>
            <UiButton v-else-if="c.status === 'scheduled' && c.left !== 0 && c.kind === 'class'" size="sm" variant="primary" :loading="busy === c.id" @click="bookClass(c)">{{ $t('احجز') }}</UiButton>
          </div>
        </section>
        <UiEmpty v-if="!classDays.length" icon="calendar" :title="$t('مفيش حصص الأسبوع ده')" />
      </template>

      <!-- mine -->
      <template v-else>
        <UiEmpty v-if="!shopper" icon="user" :title="$t('سجّل دخول تشوف كارنيهك وحجوزاتك')"><UiButton variant="primary" :to="`/s/${slug}/login?next=${encodeURIComponent(`/s/${slug}/sports?tab=mine`)}`">{{ $t('دخول') }}</UiButton></UiEmpty>
        <template v-else>
          <a v-if="card" :href="card.link" class="sh-card ssp-card">
            <UiIcon name="qr" :size="28" />
            <span class="grow stack" style="gap:0"><strong>{{ $t('كارنيه العضوية') }}</strong><span class="caption mono ltr">{{ card.code }}</span></span>
            <span class="caption t-brand">{{ $t('افتح') }}</span>
          </a>
          <h2 class="sh-h2">{{ $t('حجوزات الملاعب') }}</h2>
          <UiEmpty v-if="!mine.length" icon="ball" :title="$t('مفيش حجوزات')" />
          <div v-for="b in mine" :key="b.id" class="sh-card stack">
            <div class="row between"><strong class="mono ltr">{{ b.code }}</strong><UiBadge :tone="BOOKING_TONE[b.status]" dot>{{ BOOKING_STATUS[b.status] }}</UiBadge></div>
            <span class="sm">{{ b.facility }} · {{ fmtStore(b.starts_at, tz) }}</span>
            <div class="row between"><strong class="num">{{ fmtMoney(b.price, currency) }}</strong><span v-if="b.deposit_paid > 0" class="caption t-ok">{{ $t('عربون مدفوع {0}', [fmtMoney(b.deposit_paid, currency)]) }}</span></div>
            <UiButton v-if="b.status === 'booked' && new Date(b.starts_at).getTime() > Date.now()" size="sm" variant="danger" icon="ban" :loading="busy === b.id" @click="cancelPitch(b)">{{ $t('إلغاء الحجز') }}</UiButton>
          </div>
        </template>
      </template>
    </template>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { UiBadge, UiButton, UiEmpty, UiIcon, UiSkeleton, confirm, fmtMoney, fmtStore, storeDay, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { shop, shopper, slug } from '../store';
import { t } from '../../i18n';
import { BOOKING_STATUS, BOOKING_TONE } from '../../app/sports';
import { WEEKDAYS } from '../../app/services';
import '../../app/sports.css';

/** The customer's side of a sports complex: a pitch by the hour, a place in a class, and their own card. */
const route = useRoute(); const router = useRouter();
const d = ref<any>(null); const loading = ref(true); const busy = ref('');
const tab = ref(String(route.query.tab || ''));
const currency = computed(() => shop.value?.currency || 'EGP');
const tz = computed(() => shop.value?.timezone || 'Africa/Cairo');
const base = computed(() => `/api/v1/shop/${slug.value}`);

async function load() {
  loading.value = true;
  try {
    d.value = await api.get(`${base.value}/sports`);
    if (!tab.value) tab.value = d.value.facilities.length ? 'pitch' : d.value.classes.length ? 'class' : 'mine';
    if (!facilityId.value && d.value.facilities.length) facilityId.value = d.value.facilities[0].id;
  } catch (e) { toast.error(errText(e)); } finally { loading.value = false; }
}

// a pitch
const facilityId = ref(''); const day = ref(storeDay(tz.value)); const slots = ref<any[]>([]); const slotsBusy = ref(false); const picked = ref('');
const facility = computed(() => d.value?.facilities.find((f: any) => f.id === facilityId.value));
const strip = computed(() => Array.from({ length: 7 }, (_, i) => {
  const x = storeDay(tz.value, i); const dow = new Date(`${x}T12:00:00Z`).getUTCDay();
  return { day: x, label: i === 0 ? t('النهارده') : i === 1 ? t('بكرة') : `${WEEKDAYS[dow]} ${Number(x.slice(8))}` };
}));
const freeSlots = computed(() => slots.value.filter((s) => s.free && !s.past));
const pickedPrice = computed(() => slots.value.find((s) => s.starts_at === picked.value)?.price || 0);
async function loadSlots() {
  if (!facilityId.value) return;
  slotsBusy.value = true; picked.value = '';
  try { slots.value = (await api.get(`${base.value}/facilities/${facilityId.value}/slots${qs({ day: day.value })}`)).slots; }
  catch (e) { toast.error(errText(e)); slots.value = []; } finally { slotsBusy.value = false; }
}
watch([facilityId, day], loadSlots);
function needLogin() { router.push({ path: `/s/${slug.value}/login`, query: { next: route.fullPath } }); }
async function bookPitch() {
  if (!shopper.value) return needLogin();
  busy.value = 'pitch';
  try {
    const r = await api.post(`${base.value}/facilities/${facilityId.value}/book`, { starts_at: picked.value, minutes: facility.value.slot_minutes });
    toast.success(t('اتحجز {0} — التأكيد جاي على واتساب', [r.code])); tab.value = 'mine'; await loadMine();
  } catch (e) { toast.error(errText(e)); await loadSlots(); } finally { busy.value = ''; }
}

// classes
const classDays = computed(() => {
  const out: { day: string; label: string; items: any[] }[] = [];
  for (const c of d.value?.classes || []) {
    if (c.kind !== 'class' || new Date(c.starts_at).getTime() < Date.now()) continue;
    const x = new Date(c.starts_at).toLocaleDateString('en-CA', { timeZone: tz.value });
    let g = out.find((y) => y.day === x);
    if (!g) { const i = strip.value.find((s) => s.day === x); g = { day: x, label: i?.label || x, items: [] }; out.push(g); }
    g.items.push(c);
  }
  return out;
});
async function bookClass(c: any) {
  if (!shopper.value) return needLogin();
  busy.value = c.id;
  try { await api.post(`${base.value}/classes/${c.id}/book`, {}); toast.success(t('اتحجزلك مكان في {0}', [c.name])); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function unbookClass(c: any) {
  busy.value = c.id;
  try { await api.post(`${base.value}/classes/${c.id}/unbook`, {}); await load(); } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}

// mine
const mine = ref<any[]>([]); const card = ref<any>(null);
async function loadMine() {
  if (!shopper.value) return;
  try {
    const [b, c] = await Promise.all([api.get(`${base.value}/my-bookings`), api.get(`${base.value}/my-card`)]);
    mine.value = b.items; card.value = c;
  } catch (e) { toast.error(errText(e)); }
}
async function cancelPitch(b: any) {
  if (!(await confirm({ title: t('إلغاء {0}؟', [b.code]), danger: true }))) return;
  busy.value = b.id;
  try { await api.post(`${base.value}/my-bookings/${b.id}/cancel`, {}); await loadMine(); } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
watch(tab, (v) => { if (v === 'mine') loadMine(); });

onMounted(async () => { await load(); await loadSlots(); if (tab.value === 'mine') loadMine(); });
</script>
<style>
.ssp-tabs,.ssp-days{display:flex;gap:8px;overflow-x:auto;scrollbar-width:none}
.ssp-tabs .dk-chip,.ssp-days .dk-chip{flex:none}
.ssp-list{display:flex;flex-direction:column;gap:6px}
.ssp-fac{display:flex;gap:10px;align-items:center;width:100%;padding:12px 14px;border-radius:var(--r-3);border:1px solid var(--line);background:var(--tile);color:var(--ink);text-align:start}
.ssp-fac.on{border-color:var(--brand);box-shadow:0 0 0 2px var(--brand-soft)}
.ssp-slots{display:grid;grid-template-columns:repeat(auto-fill,minmax(92px,1fr));gap:6px}
.ssp-slot{display:flex;flex-direction:column;align-items:center;gap:2px;padding:10px 6px;border-radius:var(--r-2);border:1px solid var(--line);background:var(--tile);color:var(--ink)}
.ssp-slot.on{background:var(--brand);border-color:var(--brand);color:var(--brand-ink)}
.ssp-slot.taken,.ssp-slot:disabled{opacity:.45}
.ssp-class{display:flex;gap:10px;align-items:center;border-inline-start:4px solid var(--sc, var(--brand))}
.ssp-card{display:flex;gap:12px;align-items:center;color:inherit;text-decoration:none}
.sh-h2{margin:8px 0 0;font-size:16px}
</style>
