<template>
  <div class="stack lg">
    <PageHeader :title="requestId ? $t('استلام طلب {0}', [request?.code || '']) : $t('استلام جديد')" :description="$t('اختار الخدمة، واضغط على القطعة. كل ضغطة = قطعة بتيكت.')" :crumbs="[{ label: $t('التذاكر'), to: '/laundry' }]" />
    <UiSkeleton v-if="!setup" :lines="10" />

    <div v-else class="lc-grid">
      <div class="stack lg">
        <!-- the customer -->
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('العميل') }}</h2><UiBadge v-if="sub" tone="success" dot>{{ $t('مشترك — باقي {0} قطعة', [sub.pieces_left]) }}</UiBadge></div>
          <div class="panel-body stack">
            <template v-if="!requestId">
              <UiInput v-model="cq" icon="search" :placeholder="$t('دوّر بالموبايل أو الاسم')" :aria-label="$t('بحث عن عميل')" />
              <div v-if="hits.length" class="bk-hits"><button v-for="h in hits" :key="h.id" type="button" @click="pick(h)"><strong class="sm grow">{{ h.name }}</strong><span class="caption mono ltr t-3">{{ h.phone }}</span></button></div>
              <div class="form-grid">
                <UiField :label="$t('الاسم')" v-slot="x"><UiInput :id="x.id" v-model="f.customer_label" /></UiField>
                <UiField :label="$t('الموبايل')" :hint="$t('عليه بتوصل رسالة «هدومك جاهزة»')" v-slot="x"><UiInput :id="x.id" v-model="f.phone" dir="ltr" inputmode="tel" /></UiField>
              </div>
            </template>
            <p v-else class="sm" style="margin:0"><strong>{{ request?.customer_label }}</strong> · <span class="mono ltr">{{ request?.phone }}</span><br><span class="t-3">{{ request?.address }}</span></p>
          </div>
        </section>

        <!-- the pieces -->
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('القطع') }}</h2>
            <div class="lc-svc" role="radiogroup" :aria-label="$t('الخدمة')">
              <button v-for="s in SERVICE_KEYS" :key="s" type="button" role="radio" :aria-checked="svc === s" class="bk-chip" :class="{ on: svc === s }" @click="svc = s">{{ SERVICE()[s] }}</button>
            </div>
          </div>
          <div class="panel-body stack">
            <div class="se-tabs" style="overflow-x:auto">
              <button v-for="c in cats" :key="c" type="button" class="bk-chip" :class="{ on: cat === c }" @click="cat = c">{{ c }}</button>
            </div>
            <div class="lc-tiles">
              <button v-for="it in shownItems" :key="it.id" type="button" class="lc-tile" :disabled="it.prices[svc] == null" @click="add(it)">
                <strong class="sm">{{ it.name }}</strong>
                <span class="caption num">{{ it.prices[svc] != null ? `${fmtMoney(it.prices[svc], cur)}${it.unit !== 'piece' ? ' / ' + UNIT()[it.unit] : ''}` : $t('مش متاحة') }}</span>
              </button>
            </div>
          </div>
        </section>
      </div>

      <!-- the ticket, live -->
      <aside class="lc-side stack">
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('التذكرة') }}</h2><span class="caption t-3">{{ $t('{0} قطعة', [pieces.length]) }}</span></div>
          <div class="panel-body flush">
            <p v-if="!pieces.length" class="nf-none">{{ $t('اضغط على أي قطعة عشان تضيفها.') }}</p>
            <div v-for="(p, i) in pieces" :key="p.key" class="lc-piece" :class="{ open: openKey === p.key }">
              <div class="row" style="gap:8px">
                <span class="lc-n num">{{ i + 1 }}</span>
                <button type="button" class="lc-name grow" :aria-expanded="openKey === p.key" @click="openKey = openKey === p.key ? 0 : p.key">
                  <strong class="sm">{{ itemOf(p.item_id)?.name }}</strong>
                  <span v-if="openKey !== p.key" class="caption t-3">{{ [p.color, ...p.defects].filter(Boolean).join(' · ') || $t('اللون والعيوب') }}</span>
                </button>
                <select v-model="p.service" class="lc-mini" :aria-label="$t('الخدمة')"><option v-for="s in SERVICE_KEYS" :key="s" :value="s" :disabled="itemOf(p.item_id)?.prices[s] == null">{{ SERVICE()[s] }}</option></select>
                <input v-if="itemOf(p.item_id)?.unit !== 'piece'" v-model.number="p.qty" type="number" min="0.1" step="0.1" class="lc-mini lc-qty" dir="ltr" :aria-label="$t('الكمية')" />
                <button type="button" class="lc-x" :aria-label="$t('شيل')" @click="pieces.splice(i, 1)"><UiIcon name="close" :size="14" /></button>
              </div>
              <div v-if="openKey === p.key" class="lc-chips">
                <button v-for="c in setup.settings.colors" :key="c" type="button" class="lc-chip" :class="{ on: p.color === c }" @click="p.color = p.color === c ? '' : c">{{ c }}</button>
              </div>
              <div v-if="openKey === p.key" class="lc-chips">
                <button v-for="d in setup.settings.defects" :key="d" type="button" class="lc-chip bad" :class="{ on: p.defects.includes(d) }" @click="toggle(p.defects, d)">{{ d }}</button>
              </div>
            </div>
          </div>
        </section>

        <section class="panel">
          <div class="panel-body stack">
            <UiSwitch v-model="f.express" :label="$t('مستعجل (+{0}%)', [setup.settings.express_pct])" />
            <div class="row between sm"><span class="t-2">{{ $t('هتجهز') }}</span>
              <span class="row" style="gap:6px"><strong>{{ dueText }}</strong><UiButton size="sm" variant="ghost" icon="edit" :aria-label="$t('غيّر الميعاد')" @click="editDue = !editDue" /></span></div>
            <div v-if="editDue" class="form-grid">
              <UiInput v-model="f.due_day" type="date" dir="ltr" :aria-label="$t('اليوم')" />
              <UiInput v-model="f.due_time" type="time" dir="ltr" :aria-label="$t('الساعة')" />
            </div>
            <div class="row" style="gap:8px">
              <button type="button" class="bk-chip" :class="{ on: f.delivery === 'counter' }" @click="f.delivery = 'counter'">{{ $t('هيستلم من هنا') }}</button>
              <button type="button" class="bk-chip" :class="{ on: f.delivery === 'home' }" @click="f.delivery = 'home'">{{ $t('توصيل للبيت') }}</button>
            </div>
            <UiInput v-if="f.delivery === 'home' && !requestId" v-model="f.address" :placeholder="$t('العنوان')" :aria-label="$t('العنوان')" />
            <div class="form-grid">
              <UiField :label="$t('الرف (اختياري)')" v-slot="x"><UiInput :id="x.id" v-model="f.rack" :placeholder="$t('مثلًا 12')" /></UiField>
              <UiField :label="$t('خصم')" v-slot="x"><UiInput :id="x.id" v-model="f.discount" type="number" dir="ltr" /></UiField>
            </div>
            <UiInput v-model="f.notes" :placeholder="$t('ملاحظات (اختياري)')" :aria-label="$t('ملاحظات')" />
          </div>
        </section>

        <section class="panel">
          <div class="panel-body stack">
            <UiAlert v-if="qErr" tone="warning">{{ qErr }}</UiAlert>
            <template v-if="qt">
              <div class="bk-sum sm"><span>{{ $t('الحساب') }}</span><span class="num">{{ fmtMoney(qt.subtotal, cur) }}</span></div>
              <div v-if="qt.covered > 0" class="bk-sum sm t-ok"><span>{{ $t('من الاشتراك ({0} قطعة)', [qt.covered_pieces]) }}</span><span class="num">− {{ fmtMoney(qt.covered, cur) }}</span></div>
              <div v-if="qt.express_fee > 0" class="bk-sum sm"><span>{{ $t('مستعجل') }}</span><span class="num">+ {{ fmtMoney(qt.express_fee, cur) }}</span></div>
              <div v-if="qt.discount > 0" class="bk-sum sm"><span>{{ $t('خصم') }}</span><span class="num">− {{ fmtMoney(qt.discount, cur) }}</span></div>
              <div class="bk-sum big"><span>{{ $t('الإجمالي') }}</span><span class="num">{{ fmtMoney(qt.total, cur) }}</span></div>
            </template>
            <div v-if="qt && qt.total > 0" class="row" style="gap:8px;align-items:flex-end">
              <UiField :label="$t('دفع دلوقتي (اختياري)')" style="flex:1" v-slot="x"><UiInput :id="x.id" v-model="f.pay" type="number" dir="ltr" placeholder="0" /></UiField>
              <UiSelect v-model="f.method" :options="METHODS()" :aria-label="$t('طريقة الدفع')" style="width:130px" />
            </div>
            <div class="row" style="gap:6px"><UiButton v-if="qt && qt.total > 0" size="sm" variant="ghost" @click="f.pay = String(qt.total)">{{ $t('دفع الكل') }}</UiButton></div>
            <UiButton variant="primary" icon="check" block :disabled="!ready" :loading="saving" @click="save">{{ $t('سجّل واطبع') }}</UiButton>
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
import { UiAlert, UiBadge, UiButton, UiField, UiIcon, UiInput, UiSelect, UiSkeleton, UiSwitch, fmtMoney, storeDay, toast, zonedIso } from '../../ui';
import { api, errText, qs } from '../../api';
import { me } from '../session';
import { t } from '../../i18n';
import { stampIn } from '../bookings';
import { METHODS, SERVICE, SERVICE_KEYS, UNIT } from '../laundry';
import '../nursery.css';
import '../bookings.css';

/**
 * The counter: one tap per piece. Choose the service once, tap the items as they come out of the bag, mark a
 * colour and any defect the customer should see written down, and the ticket prices itself on the server.
 */
const route = useRoute(); const router = useRouter();
const requestId = computed(() => String(route.query.request || ''));
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
const setup = ref<any>(null); const request = ref<any>(null);
const svc = ref<string>('wash_iron'); const cat = ref('');
const cats = computed<string[]>(() => [...new Set<string>((setup.value?.items || []).map((i: any) => i.category || t('أخرى')))]);
const shownItems = computed(() => (setup.value?.items || []).filter((i: any) => (i.category || t('أخرى')) === cat.value));
const itemOf = (id: string) => setup.value?.items.find((i: any) => i.id === id);
let seq = 0;
const pieces = ref<any[]>([]);
/** the newest piece is open for its colour and defects; earlier ones fold to one line (a tap opens one again) */
const openKey = ref(0);
function add(it: any) { const key = ++seq; pieces.value.push({ key, item_id: it.id, service: svc.value, qty: 1, color: '', defects: [] as string[] }); openKey.value = key; }
function toggle(list: string[], v: string) { const i = list.indexOf(v); if (i >= 0) list.splice(i, 1); else list.push(v); }

const f = reactive({ customer_id: '', customer_label: '', phone: '', express: false, due_day: '', due_time: '', delivery: 'counter', address: '', rack: '', discount: '', notes: '', pay: '', method: 'cash' });
const editDue = ref(false);
const dueIso = computed(() => (editDue.value && f.due_day && f.due_time ? zonedIso(f.due_day, f.due_time, tz.value) : null));
const dueText = computed(() => {
  if (dueIso.value) return stampIn(dueIso.value, tz.value);
  const h = f.express ? setup.value?.settings.express_hours : setup.value?.settings.normal_hours;
  return h ? stampIn(new Date(Date.now() + h * 3600000).toISOString(), tz.value) : '';
});

/* the customer */
const cq = ref(''); const hits = ref<any[]>([]); const sub = ref<any>(null); let ctimer: any = null;
watch(cq, (v) => {
  clearTimeout(ctimer);
  if (v.trim().length < 2) { hits.value = []; return; }
  ctimer = setTimeout(async () => { try { hits.value = (await api.get(`/api/v1/customers/search${qs({ q: v.trim() })}`)).items; } catch { hits.value = []; } }, 250);
});
async function pick(h: any) {
  f.customer_id = h.id; f.customer_label = h.name; f.phone = h.phone || ''; hits.value = []; cq.value = '';
  try { sub.value = (await api.get(`/api/v1/laundry/customers/${h.id}/sub`)).sub; } catch { sub.value = null; }
}

/* the live price */
const body = () => ({
  customer_id: (requestId.value ? request.value?.customer_id : f.customer_id) || null, customer_label: f.customer_label.trim() || request.value?.customer_label || 'عميل',
  phone: f.phone.trim() || null, pieces: pieces.value.map((p) => ({ item_id: p.item_id, service: p.service, qty: Number(p.qty) || 1, color: p.color || null, defects: p.defects })),
  express: f.express, due_at: dueIso.value, discount: Number(f.discount) || 0, use_sub: true, delivery: f.delivery, address: f.address.trim() || null, rack: f.rack.trim() || null, notes: f.notes.trim() || null,
});
const qt = ref<any>(null); const qErr = ref(''); let qseq = 0; let qtimer: any = null;
async function requote() {
  if (!pieces.value.length) { qt.value = null; qErr.value = ''; return; }
  const my = ++qseq;
  try { const r = await api.post('/api/v1/laundry/quote', body()); if (my === qseq) { qt.value = r; qErr.value = ''; } }
  catch (e) { if (my === qseq) { qt.value = null; qErr.value = errText(e); } }
}
watch(() => JSON.stringify([pieces.value, f.express, f.discount, f.customer_id]), () => { clearTimeout(qtimer); qtimer = setTimeout(requote, 250); });

const ready = computed(() => !!qt.value && pieces.value.length > 0 && (!!requestId.value || f.customer_label.trim().length >= 2) && (!f.pay || Number(f.pay) <= (qt.value?.total || 0)));
const saving = ref(false);
async function save() {
  saving.value = true;
  try {
    const pay = Number(f.pay) > 0 ? { amount: Number(f.pay), method: f.method } : null;
    let o: any;
    if (requestId.value) {
      o = await api.post(`/api/v1/laundry/orders/${requestId.value}/receive`, body());
      if (pay) await api.post(`/api/v1/laundry/orders/${o.id}/payments`, pay);
    } else o = await api.post('/api/v1/laundry/orders', { ...body(), pay });
    toast.success(t('اتسجلت — تذكرة {0}', [o.code]));
    router.push(`/laundry/${o.id}/print`);
  } catch (e) { toast.error(errText(e)); } finally { saving.value = false; }
}

onMounted(async () => {
  try {
    setup.value = await api.get('/api/v1/laundry/setup');
    svc.value = setup.value.settings.default_service || 'wash_iron';
    cat.value = cats.value[0] || '';
    f.due_day = storeDay(tz.value);
    if (requestId.value) {
      request.value = (await api.get(`/api/v1/laundry/orders/${requestId.value}`)).order;
      f.express = !!request.value.express; f.delivery = request.value.delivery || 'home';
      if (request.value.customer_id) { try { sub.value = (await api.get(`/api/v1/laundry/customers/${request.value.customer_id}/sub`)).sub; } catch { /* no subscription */ } }
    }
  } catch (e) { toast.error(errText(e)); }
});
</script>
<style>
.lc-grid{display:grid;grid-template-columns:minmax(0,1fr) 420px;gap:20px;align-items:start}
.lc-side{position:sticky;top:16px}
.lc-svc{display:flex;gap:6px;flex-wrap:wrap}
.lc-tiles{display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:8px}
.lc-tile{display:flex;flex-direction:column;align-items:flex-start;gap:4px;padding:14px 12px;border-radius:var(--r-2);border:1px solid var(--line);background:var(--tile);color:var(--ink);text-align:start;min-height:72px}
.lc-tile:hover:not(:disabled){border-color:var(--brand);background:color-mix(in srgb,var(--brand) 6%,var(--tile))}
.lc-tile:active:not(:disabled){transform:scale(.98)}
.lc-tile:disabled{opacity:.4}
.lc-piece{display:flex;flex-direction:column;gap:6px;padding:10px 14px;border-bottom:1px solid var(--line)}
.lc-piece:last-child{border-bottom:0}
.lc-n{width:22px;height:22px;border-radius:50%;display:grid;place-items:center;background:var(--tile-2);font-size:12px;flex:none}
.lc-mini{height:30px;border-radius:var(--r-1,6px);border:1px solid var(--line-strong);background:var(--tile);color:var(--ink);font-size:12.5px;padding:0 6px}
.lc-qty{width:64px}
.lc-x{width:28px;height:28px;border:0;border-radius:50%;background:transparent;color:var(--ink-3);display:grid;place-items:center}
.lc-x:hover{background:var(--bad-soft);color:var(--bad)}
.lc-chips{display:flex;gap:4px;flex-wrap:wrap}
.lc-name{display:flex;flex-direction:column;align-items:flex-start;gap:0;border:0;background:none;color:var(--ink);padding:0;text-align:start;min-width:0}
.lc-piece.open{background:color-mix(in srgb,var(--brand) 4%,transparent)}
.lc-chip{font-size:11.5px;padding:2px 8px;border-radius:99px;border:1px solid var(--line);background:transparent;color:var(--ink-2)}
.lc-chip.on{background:var(--brand);border-color:var(--brand);color:var(--brand-ink)}
.lc-chip.bad.on{background:var(--bad);border-color:var(--bad);color:#fff}
@media (max-width:1100px){.lc-grid{grid-template-columns:1fr}.lc-side{position:static}}
</style>
