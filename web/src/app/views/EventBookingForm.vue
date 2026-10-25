<template>
  <div class="stack lg">
    <PageHeader :title="editId ? $t('تعديل الحجز {0}', [code]) : $t('حجز جديد')" :description="editId ? '' : $t('اختار القاعة واليوم والفترة، والسعر بيتحسب قدامك.')" :crumbs="editId ? [{ label: $t('الحجوزات'), to: '/events' }, { label: code, to: `/events/${editId}` }] : [{ label: $t('الحجوزات'), to: '/events' }]" />
    <UiSkeleton v-if="!setup" :lines="10" />
    <UiEmpty v-else-if="!setup.spaces.length" icon="building" :title="$t('لسه مفيش قاعات')" :text="$t('ضيف القاعة وفتراتها وأسعارها الأول.')">
      <UiButton v-if="can('events.manage')" variant="primary" icon="settings" to="/events/setup">{{ $t('إعداد القاعة') }}</UiButton>
    </UiEmpty>

    <div v-else class="bk-grid">
      <div class="stack lg">
        <!-- when and where -->
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('1. القاعة والميعاد') }}</h2></div>
          <div class="panel-body stack">
            <div v-if="setup.spaces.length > 1" class="bk-picks" role="radiogroup" :aria-label="$t('القاعة')">
              <button v-for="s in setup.spaces" :key="s.id" type="button" role="radio" :aria-checked="f.space_id === s.id" class="bk-pick" :class="{ on: f.space_id === s.id }" @click="f.space_id = s.id">
                <span class="ec-key" :style="{ '--c': s.color || '#5B8DEF' }"><strong>{{ s.name }}</strong></span>
                <span class="caption t-3">{{ $t('لحد {0} ضيف · {1}', [s.capacity, fmtMoney(s.price, cur)]) }}</span>
              </button>
            </div>
            <div class="form-grid">
              <UiField :label="$t('اليوم')" :hint="f.day ? dayText(f.day, true) : ''" v-slot="x"><UiInput :id="x.id" v-model="f.day" type="date" dir="ltr" /></UiField>
              <UiField :label="$t('عدد الضيوف')" :hint="space ? $t('القاعة بتشيل {0}', [space.capacity]) : ''" v-slot="x"><UiInput :id="x.id" v-model="f.guests" type="number" dir="ltr" /></UiField>
            </div>
            <div class="stack sm-gap">
              <span class="sm t-2">{{ $t('الفترة') }}</span>
              <div class="bk-picks" role="radiogroup" :aria-label="$t('الفترة')">
                <button v-for="s in space?.sessions || []" :key="s.key" type="button" role="radio" :aria-checked="!f.custom && f.session_key === s.key" class="bk-pick" :class="{ on: !f.custom && f.session_key === s.key }" :disabled="!!taken[s.key]" @click="f.custom = false; f.session_key = s.key">
                  <strong class="sm">{{ s.name }}</strong><span class="caption t-3 num">{{ s.from }} – {{ s.to }}</span>
                  <span v-if="taken[s.key]" class="bk-tag">{{ $t('محجوزة ({0})', [taken[s.key]]) }}</span>
                  <span v-else-if="f.day" class="bk-tag ok">{{ $t('فاضية') }}</span>
                </button>
                <button type="button" role="radio" :aria-checked="f.custom" class="bk-pick" :class="{ on: f.custom }" @click="f.custom = true; f.session_key = ''">
                  <strong class="sm">{{ $t('ساعات تانية') }}</strong><span class="caption t-3">{{ $t('حدد من لحد') }}</span>
                </button>
              </div>
              <div v-if="f.custom" class="form-grid">
                <UiField :label="$t('من الساعة')" v-slot="x"><UiInput :id="x.id" v-model="f.from" type="time" dir="ltr" /></UiField>
                <UiField :label="$t('لحد الساعة')" :hint="f.from && f.to && f.to <= f.from ? $t('بعد نص الليل') : ''" v-slot="x"><UiInput :id="x.id" v-model="f.to" type="time" dir="ltr" /></UiField>
              </div>
            </div>
          </div>
        </section>

        <!-- what is included -->
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('2. الباقة والإضافات') }}</h2></div>
          <div class="panel-body stack">
            <div class="bk-picks" role="radiogroup" :aria-label="$t('الباقة')">
              <button type="button" role="radio" :aria-checked="!f.package_id" class="bk-pick" :class="{ on: !f.package_id }" @click="f.package_id = ''"><strong class="sm">{{ $t('القاعة بس') }}</strong><span class="caption t-3">{{ $t('من غير باقة') }}</span></button>
              <button v-for="p in setup.packages" :key="p.id" type="button" role="radio" :aria-checked="f.package_id === p.id" class="bk-pick" :class="{ on: f.package_id === p.id }" @click="f.package_id = p.id">
                <strong class="sm">{{ p.name }}</strong>
                <span class="caption t-2 num">{{ packagePrice(p) }}</span>
                <span v-if="p.includes?.length" class="caption t-3">{{ p.includes.join('، ') }}</span>
                <span v-if="p.min_guests" class="caption t-3">{{ $t('من {0} ضيف', [p.min_guests]) }}</span>
              </button>
            </div>
            <div v-if="setup.extras.length" class="stack sm-gap">
              <span class="sm t-2">{{ $t('إضافات') }}</span>
              <div v-for="x in setup.extras" :key="x.id" class="row" style="gap:10px">
                <UiSwitch :model-value="!!f.extras[x.id]" :label="x.name" @update:model-value="(v: boolean) => (f.extras[x.id] = v ? 1 : 0)" />
                <span class="grow"></span>
                <span class="caption t-3 num">{{ x.per_guest ? $t('{0} للفرد', [fmtMoney(x.price, cur)]) : fmtMoney(x.price, cur) }}</span>
                <UiInput v-if="f.extras[x.id] && !x.per_guest" v-model.number="f.extras[x.id]" type="number" dir="ltr" style="width:76px" :aria-label="$t('العدد')" />
              </div>
            </div>
            <UiField :label="$t('خصم')" :hint="$t('مبلغ بيتشال من الإجمالي')" v-slot="x"><UiInput :id="x.id" v-model="f.discount" type="number" dir="ltr" style="max-width:200px" /></UiField>
          </div>
        </section>

        <!-- who -->
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('3. صاحب المناسبة') }}</h2></div>
          <div class="panel-body stack">
            <div v-if="can('customer.view')" class="stack sm-gap">
              <UiInput v-model="cq" icon="search" :placeholder="$t('دوّر على عميل قديم بالاسم أو الموبايل')" :aria-label="$t('بحث عن عميل')" />
              <div v-if="hits.length" class="bk-hits">
                <button v-for="h in hits" :key="h.id" type="button" @click="pick(h)"><strong class="sm grow">{{ h.name }}</strong><span class="caption mono ltr t-3">{{ h.phone }}</span></button>
              </div>
              <div v-if="f.customer_id" class="row" style="gap:8px"><UiBadge tone="success" dot>{{ $t('عميل مسجّل') }}</UiBadge><UiButton size="sm" variant="ghost" @click="f.customer_id = ''">{{ $t('شيل الربط') }}</UiButton></div>
            </div>
            <div class="form-grid">
              <UiField :label="$t('الاسم')" v-slot="x"><UiInput :id="x.id" v-model="f.customer_label" /></UiField>
              <UiField :label="$t('الموبايل')" :hint="$t('عليه بتوصل رسايل الحجز على واتساب')" v-slot="x"><UiInput :id="x.id" v-model="f.phone" dir="ltr" inputmode="tel" /></UiField>
              <UiField :label="$t('نوع المناسبة')" v-slot="x"><UiSelect :id="x.id" v-model="f.kind" :options="EVENT_KINDS()" /></UiField>
              <UiField :label="$t('اسم المناسبة (اختياري)')" v-slot="x"><UiInput :id="x.id" v-model="f.title" :placeholder="$t('فرح أحمد ونورهان')" /></UiField>
              <UiField v-if="setup.staff.length" :label="$t('المسؤول عن المناسبة')" v-slot="x"><UiSelect :id="x.id" v-model="f.coordinator_id" :options="[{ value: '', label: '—' }, ...setup.staff.map((u: any) => ({ value: u.id, label: u.name }))]" /></UiField>
            </div>
            <UiField :label="$t('ملاحظات')" v-slot="x"><UiTextarea :id="x.id" v-model="f.notes" :rows="3" /></UiField>
          </div>
        </section>
      </div>

      <!-- the price, live -->
      <aside class="bk-side stack">
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('الحساب') }}</h2><UiIcon v-if="quoting" name="spinner" :size="16" class="spin t-3" /></div>
          <div class="panel-body stack">
            <p v-if="!qt && !qErr" class="sm t-3" style="margin:0">{{ $t('اختار اليوم والفترة عشان يظهر السعر.') }}</p>
            <UiAlert v-if="qErr" tone="warning">{{ qErr }}</UiAlert>
            <template v-if="qt">
              <UiAlert v-if="past" tone="warning">{{ $t('اليوم ده عدّى') }}</UiAlert>
              <UiAlert v-if="!qt.free" tone="danger">{{ $t('القاعة محجوزة في الوقت ده ({0}) — اختار فترة أو يوم تاني', [qt.clash.code]) }}</UiAlert>
              <div class="caption t-2">{{ dayText(f.day, true) }} · {{ qt.from }} – {{ qt.to }}</div>
              <div class="bk-lines">
                <div v-for="(l, i) in qt.lines" :key="i" class="bk-line"><span class="grow">{{ l.name }}<span v-if="l.qty > 1" class="t-3 num"> × {{ l.qty }}</span></span><span class="num">{{ fmtMoney(l.amount, cur) }}</span></div>
              </div>
              <div v-if="qt.discount > 0" class="bk-sum sm"><span>{{ $t('خصم') }}</span><span class="num t-ok">− {{ fmtMoney(qt.discount, cur) }}</span></div>
              <div class="bk-sum big"><span>{{ $t('الإجمالي') }}</span><span class="num">{{ fmtMoney(qt.total, cur) }}</span></div>
              <div v-if="!editId" class="bk-sum sm t-2"><span>{{ $t('العربون ({0}%)', [setup.settings.deposit_pct]) }}</span><span class="num">{{ fmtMoney(qt.deposit, cur) }}</span></div>
            </template>
            <div v-if="!editId" class="stack sm-gap">
              <span class="sm t-2">{{ $t('الحجز') }}</span>
              <div class="bk-picks" style="grid-template-columns:1fr 1fr">
                <button type="button" class="bk-pick" :class="{ on: f.status === 'hold' }" @click="f.status = 'hold'"><strong class="sm">{{ $t('مبدئي') }}</strong><span class="caption t-3">{{ $t('اليوم محجوز {0} أيام لحد العربون', [setup.settings.hold_days]) }}</span></button>
                <button type="button" class="bk-pick" :class="{ on: f.status === 'confirmed' }" @click="f.status = 'confirmed'"><strong class="sm">{{ $t('مؤكد') }}</strong><span class="caption t-3">{{ $t('من غير مهلة') }}</span></button>
              </div>
            </div>
            <UiButton variant="primary" icon="check" block :disabled="!ready" :loading="saving" @click="save">{{ editId ? $t('حفظ التعديل') : $t('احجز') }}</UiButton>
            <p v-if="!editId" class="caption t-3" style="margin:0">{{ $t('بعد الحجز تقدر تاخد العربون من صفحة الحجز.') }}</p>
          </div>
        </section>
      </aside>
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiAlert, UiBadge, UiButton, UiEmpty, UiField, UiIcon, UiInput, UiSelect, UiSkeleton, UiSwitch, UiTextarea, fmtMoney, storeDay, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { EVENT_KINDS, dayText } from '../bookings';
import '../bookings.css';

/**
 * One form for a new booking and for changing one: the hall, the day and the session first (a taken session
 * cannot be picked), then the package and extras, then the family. The price on the side is the server's own
 * sum, asked again on every change, so what is shown is what is written down.
 */
const route = useRoute(); const router = useRouter();
const editId = computed(() => (route.params.id ? String(route.params.id) : ''));
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
const today = computed(() => storeDay(tz.value));
const setup = ref<any>(null); const code = ref('');
const f = reactive<any>({ space_id: '', day: String(route.query.day || ''), session_key: '', custom: false, from: '', to: '', guests: '', package_id: '', extras: {} as Record<string, number>, discount: '',
  customer_id: '', customer_label: '', phone: '', kind: 'wedding', title: '', notes: '', status: 'hold', coordinator_id: '' });
const space = computed(() => setup.value?.spaces.find((s: any) => s.id === f.space_id));
const packagePrice = (p: any) => [p.fixed > 0 ? fmtMoney(p.fixed, cur.value) : '', p.per_guest > 0 ? t('{0} للفرد', [fmtMoney(p.per_guest, cur.value)]) : ''].filter(Boolean).join(' + ');

/* which sessions are already taken that day, from the month on the calendar (this booking itself does not count) */
const monthItems = ref<any[]>([]); let loadedMonth = '';
async function loadMonth() {
  const m = f.day?.slice(0, 7); if (!m || m === loadedMonth) return;
  loadedMonth = m;
  try { monthItems.value = (await api.get(`/api/v1/events/calendar?month=${m}`)).items; } catch { monthItems.value = []; }
}
const taken = computed<Record<string, string>>(() => {
  const out: Record<string, string> = {};
  for (const b of monthItems.value) if (b.day === f.day && b.space_id === f.space_id && b.id !== editId.value && b.status !== 'request' && b.session_key) out[b.session_key] = b.customer_label;
  return out;
});

/* the live price */
const body = () => ({
  space_id: f.space_id, day: f.day, session_key: f.custom ? null : f.session_key || null, from: f.custom ? f.from || null : null, to: f.custom ? f.to || null : null,
  guests: Number(f.guests) || 0, package_id: f.package_id || null, extras: Object.entries(f.extras).filter(([, n]) => Number(n) > 0).map(([id, qty]) => ({ id, qty: Number(qty) })),
  discount: Number(f.discount) || 0, customer_id: f.customer_id || null, customer_label: f.customer_label.trim(), phone: f.phone.trim() || null, kind: f.kind,
  title: f.title.trim() || null, notes: f.notes.trim() || null, coordinator_id: f.coordinator_id || null,
});
const whenOk = computed(() => !!f.space_id && /^\d{4}-\d{2}-\d{2}$/.test(f.day) && (f.custom ? !!f.from && !!f.to : !!f.session_key));
const qt = ref<any>(null); const qErr = ref(''); const quoting = ref(false);
let qseq = 0; let qtimer: any = null;
async function requote() {
  if (!whenOk.value) { qt.value = null; qErr.value = ''; return; }
  const my = ++qseq; quoting.value = true;
  try { const r = await api.post('/api/v1/events/quote', { ...body(), customer_label: f.customer_label.trim().length >= 2 ? f.customer_label.trim() : 'عميل' }); if (my === qseq) { qt.value = r; qErr.value = ''; } }
  catch (e) { if (my === qseq) { qt.value = null; qErr.value = errText(e); } }
  finally { if (my === qseq) quoting.value = false; }
}
watch(() => [f.space_id, f.day, f.session_key, f.custom, f.from, f.to, f.guests, f.package_id, JSON.stringify(f.extras), f.discount], () => { clearTimeout(qtimer); qtimer = setTimeout(requote, 300); });
watch(() => f.day, loadMonth);
watch(() => f.space_id, (v, old) => { if (old && v !== old && !f.custom) f.session_key = ''; });

const past = computed(() => !editId.value && !!f.day && f.day < today.value);
const ready = computed(() => !!qt.value && qt.value.free && !past.value && f.customer_label.trim().length >= 2 && Number(f.guests) >= 0 && !quoting.value);

/* the family */
const cq = ref(''); const hits = ref<any[]>([]); let ctimer: any = null;
watch(cq, (v) => {
  clearTimeout(ctimer);
  if (v.trim().length < 2) { hits.value = []; return; }
  ctimer = setTimeout(async () => { try { hits.value = (await api.get(`/api/v1/customers/search${qs({ q: v.trim() })}`)).items; } catch { hits.value = []; } }, 250);
});
function pick(h: any) { f.customer_id = h.id; f.customer_label = h.name; f.phone = h.phone || ''; hits.value = []; cq.value = ''; }

const saving = ref(false);
async function save() {
  saving.value = true;
  try {
    const r = editId.value ? await api.put(`/api/v1/events/bookings/${editId.value}`, body()) : await api.post('/api/v1/events/bookings', { ...body(), status: f.status });
    toast.success(editId.value ? t('اتحفظ') : t('اتحجز — رقم الحجز {0}', [r.code]));
    router.push(`/events/${r.id}`);
  } catch (e) { toast.error(errText(e)); await requote(); } finally { saving.value = false; }
}

onMounted(async () => {
  try {
    setup.value = await api.get('/api/v1/events/setup');
    if (editId.value) {
      const { booking: b } = await api.get(`/api/v1/events/bookings/${editId.value}`);
      code.value = b.code;
      const sp = setup.value.spaces.find((s: any) => s.id === b.space_id);
      const hm = (s: string) => new Date(s).toLocaleTimeString('en-GB', { timeZone: tz.value, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
      const known = sp?.sessions?.some((s: any) => s.key === b.session_key);
      Object.assign(f, {
        space_id: b.space_id, day: b.day, session_key: known ? b.session_key : '', custom: !known, from: known ? '' : hm(b.starts_at), to: known ? '' : hm(b.ends_at),
        guests: String(b.guests), package_id: b.package_id || '', extras: Object.fromEntries((b.extras || []).map((x: any) => [x.id, x.qty])), discount: b.discount ? String(b.discount) : '',
        customer_id: b.customer_id || '', customer_label: b.customer_label, phone: b.phone || '', kind: b.kind, title: b.title || '', notes: b.notes || '', coordinator_id: b.coordinator_id || '',
      });
    } else {
      f.space_id = String(route.query.space || '') || setup.value.spaces[0]?.id || '';
      if (route.query.session) f.session_key = String(route.query.session);
    }
    await loadMonth(); requote();
  } catch (e) { toast.error(errText(e)); }
});
</script>
