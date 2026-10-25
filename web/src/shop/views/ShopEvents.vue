<template>
  <div class="stack lg">
    <h1 class="sh-h1">{{ $t('احجز القاعة') }}</h1>
    <div class="se-tabs">
      <button type="button" class="bk-chip" :class="{ on: tab === 'book' }" @click="tab = 'book'">{{ $t('المواعيد الفاضية') }}</button>
      <button type="button" class="bk-chip" :class="{ on: tab === 'mine' }" @click="tab = 'mine'">{{ $t('حجوزاتي') }}</button>
    </div>

    <UiSkeleton v-if="!d" :lines="6" />
    <template v-else-if="tab === 'book'">
      <UiEmpty v-if="!d.spaces.length" icon="building" :title="$t('مفيش قاعات متاحة دلوقتي')" />
      <template v-else>
        <!-- the hall -->
        <section class="sh-card stack">
          <span class="label">{{ $t('القاعة') }}</span>
          <button v-for="s in d.spaces" :key="s.id" type="button" class="se-opt" :class="{ on: spaceId === s.id }" @click="spaceId = s.id">
            <span class="grow stack" style="gap:0;min-width:0"><strong class="sm">{{ s.name }}</strong><span class="caption t-3">{{ $t('لحد {0} ضيف', [s.capacity]) }}</span></span>
            <span class="caption num">{{ $t('من {0}', [fmtMoney(s.price, cur)]) }}</span>
          </button>
        </section>

        <!-- the month -->
        <section class="sh-card stack">
          <div class="row between">
            <UiButton size="sm" variant="ghost" icon="chevron" class="se-prev" :disabled="month <= d.today.slice(0, 7)" :aria-label="$t('الشهر اللي فات')" @click="month = shiftMonth(month, -1)" />
            <strong class="sm">{{ monthName(month) }}</strong>
            <UiButton size="sm" variant="ghost" icon="chevron" class="se-next" :aria-label="$t('الشهر الجاي')" @click="month = shiftMonth(month, 1)" />
          </div>
          <div class="se-cal">
            <span v-for="h in WEEK_HEAD()" :key="h" class="se-head">{{ h }}</span>
            <template v-for="(week, wi) in monthGrid(month)" :key="wi">
              <button v-for="(dd, di) in week" :key="`${wi}-${di}`" type="button" class="se-day" :class="{ empty: !dd, on: dd && dd === day, full: dd && freeCount(dd) === 0 }"
                :disabled="!dd || dd < d.today || freeCount(dd) === 0" @click="dd && (day = dd)">
                <template v-if="dd"><strong>{{ Number(dd.slice(8)) }}</strong><span class="se-dots"><i v-for="s in sessions" :key="s.key" :class="{ busy: isBusy(dd, s.key) }"></i></span></template>
              </button>
            </template>
          </div>
          <p class="caption t-3" style="margin:0">{{ $t('كل نقطة فترة: الملوّنة فاضية، والرمادي محجوزة.') }}</p>
        </section>

        <!-- the session and the request -->
        <section v-if="day" class="sh-card stack">
          <strong class="sm">{{ dayText(day, true) }}</strong>
          <div class="se-sessions">
            <button v-for="s in sessions" :key="s.key" type="button" class="se-opt" :class="{ on: sessionKey === s.key }" :disabled="isBusy(day, s.key)" @click="sessionKey = s.key">
              <span class="grow stack" style="gap:0"><strong class="sm">{{ s.name }}</strong><span class="caption t-3 num">{{ s.from }} – {{ s.to }}</span></span>
              <span class="caption" :class="isBusy(day, s.key) ? 't-bad' : 't-ok'">{{ isBusy(day, s.key) ? $t('محجوزة') : $t('فاضية') }}</span>
            </button>
          </div>
          <template v-if="sessionKey">
            <UiField :label="$t('نوع المناسبة')" v-slot="x"><UiSelect :id="x.id" v-model="f.kind" :options="EVENT_KINDS()" /></UiField>
            <UiField :label="$t('عدد الضيوف تقريبًا')" v-slot="x"><UiInput :id="x.id" v-model="f.guests" type="number" dir="ltr" inputmode="numeric" /></UiField>
            <div v-if="d.packages.length" class="stack sm-gap">
              <span class="label">{{ $t('الباقة (اختياري)') }}</span>
              <button type="button" class="se-opt" :class="{ on: !f.package_id }" @click="f.package_id = ''"><strong class="sm grow">{{ $t('هنتفق بعدين') }}</strong></button>
              <button v-for="p in d.packages" :key="p.id" type="button" class="se-opt" :class="{ on: f.package_id === p.id }" @click="f.package_id = p.id">
                <span class="grow stack" style="gap:0;min-width:0"><strong class="sm">{{ p.name }}</strong><span v-if="p.includes?.length" class="caption t-3">{{ p.includes.join('، ') }}</span></span>
                <span class="caption num">{{ [p.fixed > 0 ? fmtMoney(p.fixed, cur) : '', p.per_guest > 0 ? $t('{0} للفرد', [fmtMoney(p.per_guest, cur)]) : ''].filter(Boolean).join(' + ') }}</span>
              </button>
            </div>
            <UiField :label="$t('ملاحظات (اختياري)')" v-slot="x"><UiTextarea :id="x.id" v-model="f.notes" :rows="2" /></UiField>
            <UiButton variant="primary" icon="send" block :disabled="!(Number(f.guests) > 0)" :loading="busy" @click="send">{{ shopper ? $t('ابعت طلب الحجز') : $t('سجّل دخول وابعت الطلب') }}</UiButton>
            <p class="caption t-3" style="margin:0">{{ $t('ده طلب مش حجز نهائي — القاعة هتكلمك تأكد معاك السعر والعربون.') }}</p>
          </template>
        </section>
      </template>
    </template>

    <template v-else>
      <UiEmpty v-if="!shopper" icon="user" :title="$t('سجّل دخول تشوف حجوزاتك')"><UiButton variant="primary" :to="`/s/${slug}/login?next=${encodeURIComponent(`/s/${slug}/events?tab=mine`)}`">{{ $t('دخول') }}</UiButton></UiEmpty>
      <UiSkeleton v-else-if="!mine" :lines="4" />
      <UiEmpty v-else-if="!mine.length" icon="calendar" :title="$t('مفيش حجوزات لسه')" />
      <div v-for="b in mine || []" :key="b.id" class="sh-card stack">
        <div class="row between"><strong>{{ b.title || b.kind_text }}</strong><UiBadge :tone="EVENT_TONE[b.status]" dot>{{ EVENT_STATUS()[b.status] }}</UiBadge></div>
        <span class="sm">{{ b.space }} · {{ dayText(b.day, true) }} · {{ tm(b.starts_at) }}</span>
        <span class="caption t-3"><span class="mono ltr">{{ b.code }}</span> · {{ $t('{0} ضيف', [b.guests]) }}</span>
        <div v-if="b.status !== 'request' && b.status !== 'cancelled'" class="row between sm">
          <span>{{ $t('اتدفع {0} من {1}', [fmtMoney(b.paid, cur), fmtMoney(b.total, cur)]) }}</span>
          <strong v-if="b.total - b.paid > 0" class="num t-bad">{{ $t('باقي {0}', [fmtMoney(b.total - b.paid, cur)]) }}</strong>
        </div>
        <span v-if="b.status === 'hold' && b.hold_until" class="caption t-2">{{ $t('اليوم محجوزلك لحد {0} — ادفع العربون عشان يتأكد.', [stampIn(b.hold_until, tz)]) }}</span>
      </div>
    </template>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { UiBadge, UiButton, UiEmpty, UiField, UiInput, UiSelect, UiSkeleton, UiTextarea, fmtMoney, toast } from '../../ui';
import { api, errText } from '../../api';
import { shop, shopper, slug } from '../store';
import { t } from '../../i18n';
import { EVENT_KINDS, EVENT_STATUS, EVENT_TONE, WEEK_HEAD, dayText, monthGrid, monthName, shiftMonth, stampIn, timeIn } from '../../app/bookings';
import '../../app/bookings.css';

/** The hall in the customer's app: which nights are free this month, and a request the hall calls back about. */
const route = useRoute(); const router = useRouter();
const cur = computed(() => shop.value?.currency || 'EGP');
const tz = computed(() => shop.value?.timezone || 'Africa/Cairo');
const tm = (s: any) => timeIn(s, tz.value);
const tab = ref(route.query.tab === 'mine' ? 'mine' : 'book');
const d = ref<any>(null); const month = ref(''); const spaceId = ref(''); const day = ref(''); const sessionKey = ref('');
const f = reactive({ kind: 'wedding', guests: '', package_id: '', notes: '' });
const sessions = computed<any[]>(() => d.value?.spaces.find((s: any) => s.id === spaceId.value)?.sessions || []);
const busySet = computed(() => new Set((d.value?.busy || []).filter((b: any) => b.space_id === spaceId.value).map((b: any) => `${b.day}|${b.session_key}`)));
const isBusy = (dd: string, key: string) => busySet.value.has(`${dd}|${key}`);
const freeCount = (dd: string) => sessions.value.filter((s) => !isBusy(dd, s.key)).length;

async function load() {
  try {
    const r = await api.get(`/api/v1/shop/${slug.value}/events${month.value ? `?month=${month.value}` : ''}`);
    d.value = r; if (!month.value) month.value = r.month;
    if (!spaceId.value) spaceId.value = r.spaces[0]?.id || '';
  } catch (e) { toast.error(errText(e)); }
}
watch(month, (v, old) => { if (old) { day.value = ''; sessionKey.value = ''; load(); } });
watch(spaceId, () => { sessionKey.value = ''; });
watch(day, () => { sessionKey.value = ''; });

const busy = ref(false);
async function send() {
  if (!shopper.value) { router.push({ path: `/s/${slug.value}/login`, query: { next: route.fullPath } }); return; }
  busy.value = true;
  try {
    const r = await api.post(`/api/v1/shop/${slug.value}/events/request`, { space_id: spaceId.value, day: day.value, session_key: sessionKey.value, guests: Number(f.guests), package_id: f.package_id || null, kind: f.kind, notes: f.notes.trim() || null });
    toast.success(t('طلبك وصل — رقمه {0}. هنكلمك قريب.', [r.code])); day.value = ''; tab.value = 'mine';
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}

const mine = ref<any[] | null>(null);
async function loadMine() { if (!shopper.value) return; mine.value = null; try { mine.value = (await api.get(`/api/v1/shop/${slug.value}/events/mine`)).items; } catch (e) { toast.error(errText(e)); mine.value = []; } }
watch(tab, (v) => { router.replace({ query: v === 'mine' ? { tab: 'mine' } : {} }); if (v === 'mine') loadMine(); });
onMounted(() => { load(); if (tab.value === 'mine') loadMine(); });
</script>
<style>
.se-opt{display:flex;gap:10px;align-items:center;width:100%;padding:12px 14px;border-radius:var(--r-3);border:1px solid var(--line);background:var(--tile);color:var(--ink);text-align:start}
.se-opt.on{border-color:var(--brand);box-shadow:0 0 0 2px var(--brand-soft)}
.se-opt:disabled{opacity:.5}
.se-sessions{display:flex;flex-direction:column;gap:6px}
.se-cal{display:grid;grid-template-columns:repeat(7,1fr);gap:4px}
.se-head{text-align:center;font-size:11px;color:var(--ink-3);padding:2px 0}
.se-day{aspect-ratio:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;border-radius:var(--r-2);border:1px solid var(--line);background:var(--tile);color:var(--ink);padding:0}
.se-day.empty{border:0;background:transparent}
.se-day:disabled:not(.empty){opacity:.4}
.se-day.on{background:var(--brand);border-color:var(--brand);color:var(--brand-ink)}
.se-dots{display:flex;gap:3px}
.se-dots i{width:6px;height:6px;border-radius:50%;background:var(--ok)}
.se-dots i.busy{background:var(--line-strong)}
.se-day.on .se-dots i{background:var(--brand-ink)}
.se-day.on .se-dots i.busy{opacity:.4}
[dir=rtl] .se-next svg{transform:scaleX(-1)} [dir=ltr] .se-prev svg{transform:scaleX(-1)}
</style>
