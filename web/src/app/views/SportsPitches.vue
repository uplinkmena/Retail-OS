<template>
  <div class="stack lg">
    <PageHeader :title="$t('الملاعب')" :description="$t('لوحة اليوم لكل ملعب: الفاضي بسعره (نهاري أو ليلي) والمحجوز باسم صاحبه. اضغط على ميعاد فاضي تحجزه، وعلى حجز تحاسبه.')">
      <template #actions>
        <UiSelect v-if="branches.length > 1" v-model="branchId" :options="branches.map((b: any) => ({ value: b.id, label: b.name }))" />
        <UiButton icon="refresh" :loading="loading" :aria-label="$t('تحديث')" @click="load" />
      </template>
    </PageHeader>

    <div class="pt-days">
      <button v-for="d in strip" :key="d.day" type="button" class="pt-day" :class="{ on: d.day === day }" @click="day = d.day">
        <span class="caption">{{ d.name }}</span><strong class="num">{{ d.num }}</strong>
      </button>
      <UiInput v-model="day" type="date" dir="ltr" class="pt-pick" :aria-label="$t('اختار يوم')" />
    </div>

    <UiSkeleton v-if="loading && !d" :lines="6" />
    <UiError v-else-if="error" @retry="load" />
    <template v-else-if="d">
      <UiEmpty v-if="!d.facilities.length" icon="ball" :title="$t('لسه مفيش ملاعب')" :text="$t('ضيف الملاعب وأسعارها من «إعداد الصالة».')">
        <UiButton v-if="can('sports.manage')" variant="primary" to="/sports-setup?tab=facilities">{{ $t('إعداد الصالة') }}</UiButton>
      </UiEmpty>
      <div class="pt-legend caption t-3" v-else>
        <span><i class="pt-sw free"></i>{{ $t('فاضي') }}</span><span><i class="pt-sw night"></i>{{ $t('سعر ليلي') }}</span><span><i class="pt-sw booked"></i>{{ $t('محجوز') }}</span><span><i class="pt-sw arrived"></i>{{ $t('وصل') }}</span><span><i class="pt-sw done"></i>{{ $t('اتحاسب') }}</span>
        <span class="grow"></span><span>{{ $t('إيراد اليوم المحجوز: {0}', [fmtMoney(dayTotal, currency)]) }}</span>
      </div>
      <section v-for="f in d.facilities" :key="f.facility.id" class="panel">
        <div class="panel-head">
          <h2>{{ f.facility.name }} <span v-if="f.facility.sport" class="caption t-3">· {{ f.facility.sport }}</span></h2>
          <span class="caption t-3">{{ $t('نهاري {0} · ليلي {1} للساعة', [fmtMoney(f.facility.price_day, currency), fmtMoney(f.facility.price_night, currency)]) }}</span>
        </div>
        <div class="panel-body pt-slots">
          <button v-for="s in f.slots" :key="s.starts_at" type="button" class="pt-slot" :class="slotClass(f, s)" :disabled="s.past && !s.booking" @click="tap(f, s)">
            <span class="num pt-time">{{ fmtStore(s.starts_at, tz, false) }}</span>
            <template v-if="s.booking"><span class="pt-who">{{ s.booking.label }}</span><span class="caption mono ltr">{{ s.booking.code }}</span></template>
            <span v-else class="caption num">{{ fmtMoney(s.price, currency) }}</span>
          </button>
        </div>
      </section>
    </template>

    <!-- booking -->
    <UiModal :open="!!draft" :title="draft ? $t('حجز {0}', [draft.facility.name]) : ''" size="md" @close="draft = null">
      <div v-if="draft" class="stack">
        <div class="row between sm"><span>{{ fmtStore(draft.starts_at, tz) }}</span><strong class="num">{{ fmtMoney(draftPrice, currency) }}</strong></div>
        <div class="pt-lengths">
          <button v-for="n in lengths" :key="n" type="button" class="dk-chip" :class="{ on: draft.minutes === n }" @click="draft.minutes = n">{{ n % 60 ? $t('{0} دقيقة', [n]) : $t('{0} ساعة', [n / 60]) }}</button>
        </div>
        <UiField :label="$t('العضو')" :hint="$t('دوّر بالموبايل أو الاسم — أو اكتب اسم ورقم لو مش عضو')" v-slot="x">
          <div class="row" style="gap:6px">
            <UiInput :id="x.id" v-model="who" icon="search" :placeholder="$t('موبايل أو اسم')" @keydown.enter.prevent="findWho" />
            <UiButton icon="search" :aria-label="$t('دوّر')" @click="findWho" />
          </div>
        </UiField>
        <div v-if="hits.length" class="dk-found">
          <button v-for="h in hits" :key="h.id" type="button" class="dk-hit" :class="{ on: draft.customer_id === h.id }" @click="pickWho(h)"><strong class="sm">{{ h.name }}</strong><span class="caption mono ltr">{{ h.phone }}</span></button>
        </div>
        <template v-if="!draft.customer_id">
          <div class="dk-form">
            <UiField :label="$t('الاسم / الفريق')" v-slot="x"><UiInput :id="x.id" v-model="draft.customer_label" /></UiField>
            <UiField :label="$t('الموبايل')" :hint="$t('للتأكيد والتذكير على واتساب')" v-slot="x"><UiInput :id="x.id" v-model="draft.phone" dir="ltr" inputmode="tel" /></UiField>
          </div>
        </template>
        <UiAlert v-else tone="success">{{ $t('باسم {0}', [draft.customer_name]) }} — <a href="#" @click.prevent="draft.customer_id = ''">{{ $t('غيّر') }}</a></UiAlert>
        <UiField :label="$t('عربون (اختياري)')" :hint="draft.facility.deposit ? $t('المعتاد {0}', [fmtMoney(draft.facility.deposit, currency)]) : $t('بيدخل ورديتك المفتوحة')" v-slot="x"><UiInput :id="x.id" v-model="draft.deposit" dir="ltr" inputmode="decimal" placeholder="0" /></UiField>
        <UiField :label="$t('ملاحظة')" v-slot="x"><UiInput :id="x.id" v-model="draft.note" /></UiField>
      </div>
      <template #footer>
        <UiButton variant="primary" icon="check" :loading="busy === 'book'" :disabled="!draft || (!draft.customer_id && !draft.customer_label)" @click="book">{{ $t('احجز') }}</UiButton>
        <UiButton variant="ghost" @click="draft = null">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>

    <!-- one booking -->
    <UiDrawer :open="!!b" :title="b ? b.customer_label : ''" :subtitle="b ? `${b.code} · ${facilityName(b.facility_id)}` : ''" width="440px" @close="b = null">
      <div v-if="b" class="stack">
        <UiBadge :tone="BOOKING_TONE[b.status]" dot>{{ BOOKING_STATUS[b.status] }}</UiBadge>
        <div class="pt-facts">
          <span>{{ $t('الميعاد') }}</span><strong>{{ fmtStore(b.starts_at, tz) }} – {{ fmtStore(b.ends_at, tz, false) }}</strong>
          <span>{{ $t('الموبايل') }}</span><a v-if="b.phone" class="mono ltr t-brand" :href="`tel:${b.phone}`">{{ b.phone }}</a><span v-else>—</span>
          <span>{{ $t('الحساب') }}</span><strong class="num">{{ fmtMoney(b.price, currency) }}</strong>
          <span>{{ $t('العربون') }}</span><strong class="num">{{ fmtMoney(b.deposit_paid, currency) }}</strong>
          <span>{{ $t('المتبقي') }}</span><strong class="num" :class="{ 't-bad': remaining > 0 }">{{ fmtMoney(remaining, currency) }}</strong>
          <span>{{ $t('من') }}</span><span>{{ b.source === 'online' ? $t('التطبيق') : $t('الاستقبال') }}</span>
        </div>
        <p v-if="b.note" class="caption">{{ b.note }}</p>
        <template v-if="!['done', 'cancelled'].includes(b.status) && can('booking.manage')">
          <div class="row wrap" style="gap:6px">
            <UiButton v-if="b.status === 'booked'" icon="check" @click="setStatus('arrived')">{{ $t('وصل') }}</UiButton>
            <UiButton v-if="b.status === 'booked'" icon="ban" @click="setStatus('no_show')">{{ $t('ماجاش') }}</UiButton>
            <UiButton v-if="remaining > 0" icon="cash" @click="deposit">{{ $t('عربون') }}</UiButton>
            <UiButton variant="danger" icon="close" @click="cancel">{{ $t('إلغاء الحجز') }}</UiButton>
          </div>
          <section v-if="can('pos.sell')" class="pt-pay">
            <strong class="sm">{{ $t('الحساب بعد الماتش') }}</strong>
            <UiField v-if="registers.length > 1" :label="$t('الكاشير')" v-slot="x"><UiSelect :id="x.id" v-model="pay.register_id" :options="registers.map((r: any) => ({ value: r.id, label: r.name }))" /></UiField>
            <div class="dk-methods"><button v-for="pm in PAY_METHODS" :key="pm.key" type="button" class="dk-chip" :class="{ on: pay.method === pm.key }" @click="pay.method = pm.key">{{ pm.label }}</button></div>
            <UiInput v-model="pay.amount" dir="ltr" inputmode="decimal" :aria-label="$t('المدفوع')" />
            <UiButton variant="accent" icon="cash" :loading="busy === 'settle'" @click="settle">{{ $t('حاسب {0}', [fmtMoney(remaining, currency)]) }}</UiButton>
          </section>
        </template>
      </div>
    </UiDrawer>
  </div>
</template>
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiAlert, UiBadge, UiButton, UiDrawer, UiEmpty, UiError, UiField, UiInput, UiModal, UiSelect, UiSkeleton, fmtMoney, fmtStore, prompt, storeDay, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { BOOKING_STATUS, BOOKING_TONE, PAY_METHODS } from '../sports';
import '../sports.css';

/** The pitches' day: every slot free or taken, a booking in two taps, and the bill after the game. */
const d = ref<any>(null); const loading = ref(true); const error = ref<any>(null); const busy = ref('');
const branches = ref<any[]>([]); const branchId = ref('');
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
const currency = computed(() => me.value?.tenant.currency || 'EGP');
const day = ref(storeDay(tz.value));
const strip = computed(() => {
  const base = Date.parse(`${storeDay(tz.value)}T12:00:00Z`);
  return Array.from({ length: 7 }, (_, i) => {
    const dt = new Date(base + i * 86400000);
    return { day: dt.toISOString().slice(0, 10), num: dt.getUTCDate(), name: i === 0 ? t('النهارده') : i === 1 ? t('بكرة') : dt.toLocaleDateString(undefined, { weekday: 'short', timeZone: 'UTC' }) };
  });
});
const dayTotal = computed(() => (d.value?.bookings || []).reduce((n: number, x: any) => n + x.price, 0));
const facilityName = (id: string) => d.value?.facilities.find((f: any) => f.facility.id === id)?.facility.name || '';

async function load() {
  loading.value = true; error.value = null;
  try {
    if (!branches.value.length) { const s = await api.get('/api/v1/sports/setup'); branches.value = s.branches; branchId.value = branchId.value || s.branches[0]?.id || ''; }
    d.value = await api.get(`/api/v1/sports/board${qs({ day: day.value, branch_id: branchId.value || undefined })}`);
  } catch (e) { error.value = e; } finally { loading.value = false; }
}
watch([day, branchId], load);

// a slot is night when its whole length is at the night rate (a 90-minute slot costs more than one hour's night price)
const nightOf = (f: any, s: any) => f.facility.price_night > f.facility.price_day && (s.price * 60) / f.facility.slot_minutes >= f.facility.price_night - 0.01;
function slotClass(f: any, s: any) {
  if (s.booking) return ['taken', s.booking.status];
  return { past: s.past, night: nightOf(f, s) };
}
function tap(f: any, s: any) {
  if (s.booking) { openBooking(s.booking.id); return; }
  if (!can('booking.manage')) return;
  hits.value = []; who.value = '';
  draft.value = { facility: f.facility, starts_at: s.starts_at, minutes: f.facility.slot_minutes, customer_id: '', customer_name: '', customer_label: '', phone: '', deposit: '', note: '' };
}

// booking
const draft = ref<any>(null); const who = ref(''); const hits = ref<any[]>([]);
const lengths = computed(() => { const n = draft.value?.facility.slot_minutes || 60; return [...new Set([n, 90, n * 2, n * 3].filter((x) => x >= n && x <= 240))].sort((a, b) => a - b); });
const draftPrice = computed(() => {
  if (!draft.value) return 0;
  // the board already priced each slot; a longer booking is the slots it covers
  const f = d.value.facilities.find((x: any) => x.facility.id === draft.value.facility.id);
  const start = Date.parse(draft.value.starts_at); const end = start + draft.value.minutes * 60000;
  return f.slots.filter((s: any) => Date.parse(s.starts_at) >= start && Date.parse(s.starts_at) < end)
    .reduce((n: number, s: any) => n + s.price * Math.min(1, (end - Date.parse(s.starts_at)) / (Date.parse(s.ends_at) - Date.parse(s.starts_at))), 0);
});
async function findWho() {
  if (!who.value.trim()) return;
  try { hits.value = (await api.get(`/api/v1/sports/find${qs({ q: who.value.trim() })}`)).items; if (!hits.value.length) { if (/\d{8,}/.test(who.value)) draft.value.phone = who.value.trim(); else draft.value.customer_label = who.value.trim(); } }
  catch (e) { toast.error(errText(e)); }
}
function pickWho(h: any) { draft.value.customer_id = h.id; draft.value.customer_name = h.name; hits.value = []; }
async function book() {
  busy.value = 'book';
  try {
    let deposit = null;
    if (Number(draft.value.deposit) > 0) { const boot = await api.get('/api/v1/pos/boot').catch(() => null); deposit = { amount: Number(draft.value.deposit), shift_id: boot?.shift?.id || null }; }
    const r = await api.post('/api/v1/sports/bookings', { facility_id: draft.value.facility.id, starts_at: draft.value.starts_at, minutes: draft.value.minutes, customer_id: draft.value.customer_id || null,
      customer_label: draft.value.customer_id ? null : draft.value.customer_label, phone: draft.value.customer_id ? null : draft.value.phone || null, note: draft.value.note || null, deposit });
    toast.success(t('اتحجز {0}', [r.code])); draft.value = null; await load();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}

// one booking
const b = ref<any>(null); const registers = ref<any[]>([]);
const pay = reactive({ register_id: '', method: 'cash', amount: '' });
const remaining = computed(() => (b.value ? Math.max(0, Math.round((b.value.price - b.value.deposit_paid) * 100) / 100) : 0));
async function openBooking(id: string) {
  b.value = d.value.bookings.find((x: any) => x.id === id) || null;
  if (!b.value) return;
  pay.method = 'cash'; pay.amount = String(remaining.value);
  if (can('pos.sell') && !registers.value.length) {
    try { registers.value = (await api.get('/api/v1/pos/boot')).registers.filter((r: any) => r.branch_id === branchId.value); } catch { registers.value = []; }
  }
  pay.register_id = registers.value.find((r: any) => r.open_shifts > 0)?.id || registers.value[0]?.id || '';
}
async function refreshOpen() { const id = b.value?.id; await load(); if (id) b.value = d.value.bookings.find((x: any) => x.id === id) || null; }
async function setStatus(status: string, reason: string | null = null) {
  try { await api.post(`/api/v1/sports/bookings/${b.value.id}/status`, { status, reason }); await refreshOpen(); } catch (e) { toast.error(errText(e)); }
}
async function cancel() {
  const reason = await prompt({ title: t('إلغاء {0}', [b.value.code]), label: t('السبب'), danger: true });
  if (reason === null) return;
  await setStatus('cancelled', reason || null); b.value = null;
}
async function deposit() {
  const v = await prompt({ title: t('عربون على {0}', [b.value.code]), label: t('المبلغ — بيدخل ورديتك المفتوحة'), placeholder: String(remaining.value) });
  if (!v) return;
  try {
    const boot = await api.get('/api/v1/pos/boot').catch(() => null);
    await api.post(`/api/v1/sports/bookings/${b.value.id}/deposit`, { amount: Number(v), shift_id: boot?.shift?.id || null });
    toast.success(boot?.shift ? t('اتسجّل العربون ودخل الدرج') : t('اتسجّل العربون — مفيش وردية مفتوحة فمادخلش الدرج'));
    await refreshOpen(); pay.amount = String(remaining.value);
  } catch (e) { toast.error(errText(e)); }
}
async function settle() {
  if (!pay.register_id) return toast.error(t('مفيش كاشير في الفرع ده — ضيف نقطة بيع الأول'));
  busy.value = 'settle';
  try {
    const payments = Number(pay.amount) > 0 ? [{ method: pay.method, amount: Number(pay.amount) }] : [];
    const r = await api.post(`/api/v1/sports/bookings/${b.value.id}/settle`, { register_id: pay.register_id, payments });
    toast.success(r.sale.change_given > 0 ? t('اتحاسب {0} — الباقي {1}', [r.sale.code, fmtMoney(r.sale.change_given, currency.value)]) : t('اتحاسب {0}', [r.sale.code]));
    b.value = null; await load();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}

let timer: any = null;
onMounted(async () => { await load(); timer = setInterval(() => { if (!b.value && !draft.value && !document.hidden) load(); }, 30000); });
onBeforeUnmount(() => clearInterval(timer));
</script>
<style>
.pt-days{display:flex;gap:6px;align-items:center;overflow-x:auto;scrollbar-width:none}
.pt-day{flex:none;display:flex;flex-direction:column;align-items:center;gap:0;min-width:64px;padding:6px 10px;border-radius:var(--r-3);border:1px solid var(--line);background:var(--tile);color:var(--ink-2)}
.pt-day.on{background:var(--brand);border-color:var(--brand);color:var(--brand-ink)}
.pt-day strong{font-size:18px}
.pt-pick{width:160px;flex:none}
.pt-legend{display:flex;gap:14px;flex-wrap:wrap;align-items:center}
.pt-legend span{display:inline-flex;gap:6px;align-items:center}
.pt-sw{display:inline-block;width:12px;height:12px;border-radius:3px;border:1px solid var(--line)}
.pt-sw.free{background:var(--tile)}.pt-sw.night{background:var(--tile-2);border-style:dashed}.pt-sw.booked{background:var(--brand-soft)}.pt-sw.arrived{background:var(--warn-soft)}.pt-sw.done{background:var(--ok-soft)}
.pt-slots{display:grid;grid-template-columns:repeat(auto-fill,minmax(104px,1fr));gap:6px}
.pt-slot{display:flex;flex-direction:column;align-items:flex-start;gap:2px;min-height:64px;padding:8px 10px;border-radius:var(--r-2);border:1px solid var(--line);background:var(--tile);color:var(--ink-2);text-align:start;overflow:hidden}
.pt-slot:hover:not(:disabled){border-color:var(--brand)}
.pt-slot.night{background:var(--tile-2);border-style:dashed}
.pt-slot.past{opacity:.4}
.pt-slot.taken{background:var(--brand-soft);border-color:transparent;color:var(--ink)}
.pt-slot.taken.arrived{background:var(--warn-soft)}
.pt-slot.taken.done{background:var(--ok-soft)}
.pt-slot.taken.no_show{background:var(--bad-soft)}
.pt-time{font-weight:600;color:var(--ink)}
.pt-who{font-size:var(--fs-sm);font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%}
.pt-lengths{display:flex;gap:8px;flex-wrap:wrap}
.pt-facts{display:grid;grid-template-columns:auto 1fr;gap:8px 16px;font-size:var(--fs-sm)}
.pt-facts > span:nth-child(odd){color:var(--ink-3)}
.pt-pay{display:flex;flex-direction:column;gap:10px;padding:14px;border-radius:var(--r-3);background:var(--tile-2)}
</style>
