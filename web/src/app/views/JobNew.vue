<template>
  <div class="stack lg">
    <RouterLink :to="editId ? `${base}/${editId}` : base" class="vv-back"><UiIcon name="chevron-right" :size="16" />{{ editId ? w.job : w.jobs }}</RouterLink>
    <PageHeader :title="editId ? w.editQuote : w.newJob" :description="intro" />
    <UiSkeleton v-if="!setup" :lines="8" />
    <div v-else class="jn-grid">
      <div class="stack lg" style="min-width:0">
        <section class="panel">
          <div class="panel-head"><h2>{{ kind === 'workshop' ? $t('العميل والشغلانة') : kind === 'tailor' ? $t('العميل والطلبية') : $t('العميل والطلب') }}</h2></div>
          <div class="panel-body stack">
            <div v-if="setup.settings.trades.length > 1" class="vci-chips" role="radiogroup" :aria-label="$t('الحرفة')">
              <button v-for="tr in setup.settings.trades" :key="tr" type="button" role="radio" class="bk-chip" :class="{ on: f.trade === tr }" :aria-checked="f.trade === tr" @click="setTrade(tr)">{{ TRADE()[tr] }}</button>
            </div>
            <div class="form-grid">
              <UiField :label="$t('اسم العميل')" v-slot="x">
                <div class="bis">
                  <UiInput :id="x.id" v-model="f.customer_label" icon="user" autocomplete="off" @update:model-value="searchCustomers" />
                  <div v-if="hits.length" class="bk-hits bis-hits" role="listbox">
                    <button v-for="h in hits" :key="h.id" type="button" role="option" @click="pickCustomer(h)"><span class="grow">{{ h.name }}</span><span class="caption t-3" dir="ltr">{{ h.phone }}</span></button>
                  </div>
                </div>
              </UiField>
              <UiField :label="$t('الموبايل')" v-slot="x"><UiInput :id="x.id" v-model="f.phone" type="tel" dir="ltr" inputmode="tel" /></UiField>
              <UiField v-if="kind !== 'tailor'" :label="$t('العنوان')" v-slot="x"><UiInput :id="x.id" v-model="f.address" :placeholder="$t('المعادي، شارع 9، الدور التاني')" /></UiField>
              <UiField :label="nameLabel" :hint="$t('اختياري — كلمتين تعرفها بيهم')" v-slot="x"><UiInput :id="x.id" v-model="f.title" :placeholder="ph.title" /></UiField>
            </div>
            <UiField :label="$t('طلب العميل بكلامه')" v-slot="x"><UiTextarea :id="x.id" v-model="f.request_text" :rows="2" :placeholder="ph.request" /></UiField>
          </div>
        </section>

        <section v-if="kind !== 'tailor'" class="panel">
          <div class="panel-head"><h2>{{ $t('البنود والمقاسات') }}</h2><span class="caption t-3">{{ kind === 'press' ? $t('الكمية بالقطعة والمقاس بالسنتيمتر') : $t('المقاسات بالسنتيمتر') }}</span></div>
          <div class="panel-body stack">
            <UiEmpty v-if="!lines.length" icon="tool" :title="$t('لسه مفيش بنود')" :text="$t('قست؟ ضيف بند لكل حاجة. لسه هتعاين؟ سيبها فاضية وحدد ميعاد المعاينة.')" />
            <article v-for="(l, i) in lines" :key="l.k" class="jn-line" :class="{ nosk: sk(l) === 'none' }">
              <div v-if="sk(l) !== 'none'" class="jn-sk"><MeasureSketch :kind="sk(l)" :pricing="pr(l)" :width="l.width_cm" :height="l.height_cm" :divisions="l.divisions" :fixed-part="l.fixed_part" :measure="preview[i]?.measure" /></div>
              <div class="stack" style="min-width:0;gap:12px">
                <div class="form-grid">
                  <UiField :label="$t('الصنف')" v-slot="x"><UiSelect :id="x.id" v-model="l.item_type_id" :options="[{ value: '', label: $t('بند حر') }, ...typeOptions]" @update:model-value="onType(l)" /></UiField>
                  <UiField v-if="!l.item_type_id" :label="$t('اسم البند')" v-slot="x"><UiInput :id="x.id" v-model="l.name" /></UiField>
                  <UiField v-if="!l.item_type_id" :label="$t('التسعير')" v-slot="x"><UiSelect :id="x.id" v-model="l.pricing" :options="pricingOptions" /></UiField>
                </div>
                <div class="jn-nums">
                  <label v-if="pr(l) === 'm2' || pr(l) === 'metre'" class="jn-num"><span>{{ pr(l) === 'metre' ? $t('الطول') : $t('العرض') }}</span><input v-model="l.width_cm" type="number" inputmode="decimal" min="0" step="0.5" dir="ltr" /><span class="caption t-3">{{ $t('سم') }}</span></label>
                  <label v-if="pr(l) === 'm2'" class="jn-num"><span>{{ $t('الارتفاع') }}</span><input v-model="l.height_cm" type="number" inputmode="decimal" min="0" step="0.5" dir="ltr" /><span class="caption t-3">{{ $t('سم') }}</span></label>
                  <label class="jn-num"><span>{{ pr(l) === 'hour' ? $t('الساعات') : $t('العدد') }}</span><input v-model="l.qty" type="number" inputmode="decimal" min="0.5" step="1" dir="ltr" /></label>
                  <label class="jn-num"><span>{{ $t('سعر الوحدة') }}</span><input v-model="l.unit_price" type="number" inputmode="decimal" min="0" dir="ltr" :placeholder="preview[i] ? String(preview[i].unit_price) : ''" :disabled="!can('job.manage')" /><span class="caption t-3">/ {{ UNIT()[pr(l)] }}</span></label>
                </div>
                <p v-if="!l.unit_price && nextTier(l)" class="caption t-3 jn-tier"><UiIcon name="tag" :size="13" />{{ $t('لو الكمية {0} فأكتر السعر {1} للقطعة', [fmtNum(nextTier(l).from), fmtNum(nextTier(l).price, 2)]) }}</p>
                <div v-if="sk(l) === 'opening'" class="row" style="gap:12px;flex-wrap:wrap">
                  <div class="vci-chips" role="radiogroup" :aria-label="$t('عدد الضلف')">
                    <button v-for="n in [1, 2, 3, 4]" :key="n" type="button" role="radio" class="bk-chip" :class="{ on: l.divisions === n }" :aria-checked="l.divisions === n" @click="l.divisions = n">{{ n === 1 ? $t('ضلفة واحدة') : $t('{0} ضلف', [n]) }}</button>
                  </div>
                  <UiSwitch v-if="l.divisions > 1" v-model="l.fixed_part" :label="$t('فيه جزء ثابت')" />
                </div>
                <div v-if="optionsOf(l).length" class="form-grid">
                  <UiField v-for="g in optionsOf(l)" :key="g.key" :label="g.label" v-slot="x">
                    <UiSelect :id="x.id" :model-value="l.options[g.key] || ''" :options="[{ value: '', label: '—' }, ...g.choices.map((c: any) => ({ value: c.label, label: choiceLabel(c) }))]" @update:model-value="(v: any) => (l.options = { ...l.options, [g.key]: v })" />
                  </UiField>
                </div>
                <UiField :label="$t('ملاحظة على البند')" v-slot="x"><UiInput :id="x.id" v-model="l.notes" :placeholder="kind === 'press' ? $t('اللوجو ذهبي والخلفية كحلي') : $t('شباك المطبخ — بسلك')" /></UiField>
                <div class="row between">
                  <span class="caption t-2">{{ preview[i] ? measureText(preview[i]) : '' }}</span>
                  <span class="row" style="gap:10px"><strong class="num">{{ preview[i] ? fmtMoney(preview[i].total, cur) : '—' }}</strong>
                    <button type="button" class="vv-x" :aria-label="$t('شيل البند {0}', [i + 1])" @click="lines.splice(i, 1)"><UiIcon name="trash" :size="14" /></button></span>
                </div>
              </div>
            </article>
            <UiButton icon="plus" @click="addLine">{{ lines.length ? $t('بند تاني') : $t('ضيف بند') }}</UiButton>
          </div>
        </section>
        <section v-else class="panel">
          <div class="panel-head"><h2>{{ $t('القطع والمقاسات') }}</h2><span class="caption t-3">{{ $t('المقاسات بالسنتيمتر') }}</span></div>
          <div class="panel-body"><TailorLines v-model="lines" :items="activeItems" :profiles="profiles" :preview="preview" :customer-id="f.customer_id" :customer-name="f.customer_label.trim()" /></div>
        </section>
      </div>

      <aside class="stack">
        <section id="jn-sum" class="panel">
          <div class="panel-head"><h2>{{ lines.length ? w.quote : kind === 'workshop' ? $t('المعاينة') : $t('الطلب') }}</h2><span v-if="setup.settings.trades.length === 1" class="caption t-3">{{ TRADE()[f.trade] }}</span></div>
          <div class="panel-body stack">
            <template v-if="lines.length">
              <div class="jb-facts">
                <div><span>{{ $t('الإجمالي') }}</span><strong>{{ fmtMoney(total, cur) }}</strong></div>
                <div><span>{{ $t('العربون {0}%', [setup.settings.deposit_pct]) }}</span><strong>{{ fmtMoney(deposit, cur) }}</strong></div>
              </div>
              <UiField :label="$t('ميعاد التسليم')" v-slot="x">
                <div class="stack" style="gap:8px"><UiInput :id="x.id" v-model="f.due_on" type="date" dir="ltr" />
                  <div class="vci-chips" role="group" :aria-label="$t('ميعاد سريع')"><button v-for="d in DUE" :key="d.days" type="button" class="bk-chip" :class="{ on: f.due_on === dueIn(d.days) }" :aria-pressed="f.due_on === dueIn(d.days)" @click="f.due_on = dueIn(d.days)">{{ d.label }}</button></div></div>
              </UiField>
              <UiField v-if="kind === 'tailor'" :label="$t('ميعاد البروفة')" :hint="$t('اختياري — العميل هيجيله واتساب')" v-slot="x"><UiInput :id="x.id" v-model="f.fitting_local" type="datetime-local" dir="ltr" /></UiField>
            </template>
            <UiField v-else-if="kind === 'workshop'" :label="$t('ميعاد المعاينة')" :hint="$t('سيبه فاضي لو لسه ماتحددش')" v-slot="x"><UiInput :id="x.id" v-model="f.visit_local" type="datetime-local" dir="ltr" /></UiField>
            <UiField v-if="setup.staff.length" :label="kind === 'tailor' ? $t('الخياط المسؤول') : kind === 'press' ? $t('المسؤول عن الطلب') : $t('الصنايعي المسؤول')" v-slot="x"><UiSelect :id="x.id" v-model="f.lead_user_id" :options="[{ value: '', label: '—' }, ...setup.staff.map((s: any) => ({ value: s.id, label: s.name }))]" /></UiField>
            <UiField :label="$t('ملاحظات')" v-slot="x"><UiTextarea :id="x.id" v-model="f.notes" :rows="2" /></UiField>
            <UiButton variant="primary" icon="check" block :disabled="!ok" :loading="busy" @click="save">{{ lines.length ? (kind === 'tailor' ? $t('احفظ الطلبية') : $t('احفظ عرض السعر')) : f.visit_local ? $t('سجّل المعاينة') : $t('سجّل الطلب') }}</UiButton>
          </div>
        </section>
      </aside>
    </div>
    <a v-if="lines.length && setup" href="#jn-sum" class="pf-dock" @click.prevent="toSum">
      <span class="sm">{{ kind === 'tailor' ? $t('{0} قطعة', [lines.length]) : $t('{0} بند', [lines.length]) }}</span><strong class="num">{{ fmtMoney(total, cur) }}</strong><UiIcon name="chevron-down" :size="16" />
    </a>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiButton, UiEmpty, UiField, UiIcon, UiInput, UiSelect, UiSkeleton, UiSwitch, UiTextarea, fmtMoney, fmtNum, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { TRADE, PRICING, UNIT, measureText, toLocalInput, fromLocalInput, useVertical } from '../jobs';
import MeasureSketch from '../components/MeasureSketch.vue';
import TailorLines from '../components/TailorLines.vue';
import '../bookings.css';
import '../books.css';
import '../vet.css';
import '../jobs.css';

/**
 * The measuring screen, made for a phone in the customer's house: the customer, then a card per line — the thing,
 * its width and height, how many — with the sketch and the price moving as the numbers are typed. Saved with lines
 * it is a quote; with a visit date it is a visit; with neither, an enquiry.
 */
const route = useRoute(); const router = useRouter();
const editId = computed(() => (route.params.id ? String(route.params.id) : ''));
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
const { kind, base, w } = useVertical();
const setup = ref<any>(null); const busy = ref(false);
const intro = computed(() => (kind.value === 'tailor' ? t('العميل، وبعدين كل قطعة بمقاسها — الكارت بيتحدّث وإنت بتكتب، والمقاس بيتحفظ في ملف العميل.')
  : kind.value === 'press' ? t('العميل، وبعدين كل بند بمقاسه وكميته — السعر بيتحدّث وإنت بتكتب. البروفة بعد ما تحفظ.') : t('العميل، وبعدين كل بند بمقاسه — الرسمة والسعر بيتحدثوا وإنت بتكتب. معاينة بس؟ سيب البنود فاضية.')));
const nameLabel = computed(() => (kind.value === 'tailor' ? t('اسم الطلبية') : kind.value === 'press' ? t('اسم الطلب') : t('اسم الشغلانة')));
const ph = computed(() => (kind.value === 'tailor' ? { title: t('بدلة العيد'), request: t('بدلة كحلي للفرح وقميصين') } : kind.value === 'press' ? { title: t('لافتة الصيدلية'), request: t('500 كارت وبنر للمحل') }
  : { title: t('شبابيك الدور التاني'), request: t('عايز 3 شبابيك سحاب وباب للبلكونة') }));
/** a delivery date a tap away, in the shop's own calendar */
const DUE = computed(() => [{ days: 1, label: t('بكره') }, { days: 3, label: t('3 أيام') }, { days: 7, label: t('أسبوع') }, { days: 14, label: t('أسبوعين') }]);
const dueIn = (days: number) => new Date(Date.now() + days * 86400000).toLocaleDateString('en-CA', { timeZone: tz.value });
const f = reactive<any>({ customer_id: '', customer_label: '', phone: '', address: '', title: '', trade: '', request_text: '', visit_local: '', fitting_local: '', due_on: '', lead_user_id: '', notes: '' });
let k = 0;
const lines = ref<any[]>([]);
const activeItems = computed(() => (setup.value?.items || []).filter((i: any) => i.status === 'active' && i.trade === f.trade));
const typeOptions = computed(() => (setup.value?.items || []).filter((i: any) => i.status === 'active' && i.trade === f.trade).map((i: any) => ({ value: i.id, label: `${i.name} — ${fmtNum(i.price, 2)} / ${UNIT()[i.pricing]}` })));
const pricingOptions = computed(() => Object.entries(PRICING()).map(([value, label]) => ({ value, label })));
const typeOf = (l: any) => (setup.value?.items || []).find((i: any) => i.id === l.item_type_id) || null;
const pr = (l: any) => (typeOf(l)?.pricing || l.pricing || 'piece');
const sk = (l: any) => (typeOf(l)?.sketch || (pr(l) === 'm2' ? 'opening' : 'none'));
const optionsOf = (l: any) => typeOf(l)?.options || [];
const choiceLabel = (c: any) => (c.pct || c.add ? `${c.label} (${[c.pct ? `+${c.pct}%` : '', c.add ? `+${fmtNum(c.add)}` : ''].filter(Boolean).join(' ')})` : c.label);
function setTrade(tr: string) { f.trade = tr; for (const l of lines.value) if (l.item_type_id && typeOf(l)?.trade !== tr) { l.item_type_id = ''; onType(l); } }
/** The next quantity break above this quantity: «5000 فأكتر السعر 0.45» — the nudge a print shop gives at the counter. */
const nextTier = (l: any) => { const q = Number(l.qty) || 0; return [...(typeOf(l)?.tiers || [])].filter((x: any) => Number(x.from) > q).sort((a: any, b: any) => a.from - b.from)[0] || null; };
function addLine() { const first = typeOptions.value[0]; const l = { k: k++, item_type_id: first?.value || '', name: '', pricing: 'piece', width_cm: '', height_cm: '', qty: 1, unit_price: '', options: {}, divisions: 1, fixed_part: false, notes: '', spec: blankSpec() }; lines.value.push(l); onType(l); }
/** An item's price is the catalogue's (and its quantity breaks), not a copy: the box stays empty unless somebody types over it. */
function onType(l: any) {
  const it = typeOf(l);
  if (!it) return;
  l.name = ''; l.pricing = it.pricing; l.unit_price = ''; l.divisions = it.sketch === 'opening' ? 2 : 1;
  // a workshop makes the customer choose a colour; a print shop starts from the usual (first) choice of every group, which the quote then names
  l.options = kind.value === 'press' ? Object.fromEntries((it.options || []).filter((g: any) => g.choices?.length).map((g: any) => [g.key, g.choices[0].label])) : {};
  if (it.meta?.size) { l.width_cm = it.meta.size.w; l.height_cm = it.meta.size.h; } else if (it.pricing === 'piece') { l.width_cm = ''; l.height_cm = ''; }
}
const blankSpec = () => ({ person: '', profile_id: '', gender: 'male', measures: {}, fabric: { source: 'own', name: '', metres: '', price_per_m: '' }, save: true });
const normSpec = (s: any) => { const d: any = blankSpec(); return { ...d, ...(s || {}), measures: { ...(s?.measures || {}) }, fabric: { ...d.fabric, ...(s?.fabric || {}) }, save: s?.save !== false }; };
const specOut = (l: any) => (!l.spec ? {} : { person: l.spec.person || undefined, profile_id: l.spec.profile_id || undefined, gender: l.spec.gender,
  measures: Object.fromEntries(Object.entries(l.spec.measures || {}).filter(([, v]) => v !== '' && v != null).map(([key, v]) => [key, Number(v)])),
  fabric: l.spec.fabric ? { source: l.spec.fabric.source, name: l.spec.fabric.name || undefined, metres: Number(l.spec.fabric.metres) || undefined, price_per_m: Number(l.spec.fabric.price_per_m) || undefined } : undefined, save: l.spec.save !== false });

/* ---- the tailor: the customer's people and their latest sizes */
const profiles = ref<any[]>([]);
watch(() => f.customer_id, async (id) => { profiles.value = []; if (!id || kind.value !== 'tailor') return; try { profiles.value = (await api.get(`/api/v1/tailor/profiles?customer_id=${id}`)).items; } catch { /* the card is filled by hand then */ } });

/* ---- the price, the way the server will make it */
const preview = ref<any[]>([]); const total = ref(0); const deposit = ref(0);
const bodyLines = () => lines.value.map((l) => ({ item_type_id: l.item_type_id || null, name: l.name || null, width_cm: l.width_cm === '' ? null : Number(l.width_cm), height_cm: l.height_cm === '' ? null : Number(l.height_cm), qty: Number(l.qty) || 1,
  pricing: l.item_type_id ? null : l.pricing, unit_price: l.unit_price === '' ? null : Number(l.unit_price), options: l.options, divisions: l.divisions, fixed_part: !!l.fixed_part, notes: l.notes || null, spec: specOut(l) }));
let pt: any = null;
watch(lines, () => { clearTimeout(pt); pt = setTimeout(async () => {
  if (!lines.value.length) { preview.value = []; total.value = 0; deposit.value = 0; return; }
  try { const r = await api.post('/api/v1/jobs/quote-preview', { lines: bodyLines() }); preview.value = r.lines; total.value = r.total; deposit.value = r.deposit; } catch { /* the save prices it anyway */ }
}, 300); }, { deep: true });

/* ---- the customer */
const hits = ref<any[]>([]); let ct: any = null;
function searchCustomers() { clearTimeout(ct); f.customer_id = ''; const s = f.customer_label.trim(); if (s.length < 2) { hits.value = []; return; }
  ct = setTimeout(async () => { try { hits.value = ((await api.get(`/api/v1/customers?q=${encodeURIComponent(s)}&limit=6`)).items || []).slice(0, 6); } catch { hits.value = []; } }, 250); }
function pickCustomer(h: any) { f.customer_id = h.id; f.customer_label = h.name; f.phone = h.phone || f.phone; hits.value = []; }

function toSum() { document.getElementById('jn-sum')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
const ok = computed(() => f.customer_label.trim().length >= 2 && !!f.trade && lines.value.every((l) => (l.item_type_id || (l.name && l.name.trim())) && Number(l.qty) > 0 && (pr(l) === 'piece' || pr(l) === 'hour' || (Number(l.width_cm) > 0 && (pr(l) !== 'm2' || Number(l.height_cm) > 0)))));
async function save() {
  busy.value = true;
  const nz = (s: string) => (s || '').trim() || null;
  const body: any = { customer_id: f.customer_id || null, customer_label: f.customer_label.trim(), phone: nz(f.phone), address: nz(f.address), title: nz(f.title), trade: f.trade, request_text: nz(f.request_text),
    visit_at: lines.value.length || kind.value !== 'workshop' ? null : fromLocalInput(f.visit_local, tz.value), fitting_at: kind.value === 'tailor' ? fromLocalInput(f.fitting_local, tz.value) : null, due_on: f.due_on || null, lines: bodyLines(), notes: nz(f.notes), lead_user_id: f.lead_user_id || null };
  try {
    const r = editId.value ? await api.put(`/api/v1/jobs/${editId.value}`, body) : await api.post('/api/v1/jobs', body);
    toast.success(editId.value ? t('عرض السعر اتحفظ') : lines.value.length ? t('عرض السعر اتحفظ — {0}', [r.job.code]) : t('اتسجلت — {0}', [r.job.code]));
    router.replace(`${base.value}/${r.job.id}`);
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
onMounted(async () => {
  try { setup.value = await api.get('/api/v1/jobs/setup'); } catch (e) { toast.error(errText(e)); return; }
  f.trade = setup.value.settings.trades[0] || 'general';
  if (editId.value) {
    try {
      const v = await api.get(`/api/v1/jobs/${editId.value}`);
      Object.assign(f, { customer_id: v.job.customer_id || '', customer_label: v.job.customer_label, phone: v.job.phone || '', address: v.job.address || '', title: v.job.title || '', trade: v.job.trade, request_text: v.job.request_text || '',
        visit_local: toLocalInput(v.job.visit_at, tz.value), fitting_local: toLocalInput(v.job.fitting_at, tz.value), due_on: v.job.due_on || '', lead_user_id: v.job.lead_user_id || '', notes: v.job.notes || '' });
      lines.value = v.lines.map((l: any) => ({ k: k++, item_type_id: l.item_type_id || '', name: l.item_type_id ? '' : l.name, pricing: l.pricing, width_cm: l.width_cm ?? '', height_cm: l.height_cm ?? '', qty: l.qty, unit_price: l.spec?.price_typed ? l.unit_price : '', options: l.options || {}, divisions: l.divisions, fixed_part: l.fixed_part, notes: l.notes || '', _active: null, _new: !!l.spec?.person && !l.spec?.profile_id, spec: normSpec(l.spec) }));
    } catch (e) { toast.error(errText(e)); }
  } else if (route.query.customer) {
    try { const c = await api.get(`/api/v1/customers/${route.query.customer}`); pickCustomer(c.customer || c); } catch { /* typed by hand then */ }
  }
});
</script>
<style>
.jn-grid{display:grid;grid-template-columns:minmax(0,1fr) 320px;gap:20px;align-items:start}
.jn-grid > aside{position:sticky;top:calc(var(--head-h, 60px) + 16px)}
.jn-line{display:grid;grid-template-columns:200px minmax(0,1fr);gap:16px;padding:14px;border:1px solid var(--line);border-radius:var(--r-3);background:var(--tile)}
.jn-line.nosk{grid-template-columns:1fr}
.jn-sk{display:flex;justify-content:center;align-items:flex-start;padding:6px;border-radius:var(--r-2);background:var(--tile-2)}
.jn-nums{display:flex;flex-wrap:wrap;gap:10px}
.jn-tier{display:flex;align-items:center;gap:6px;margin:0}
.jn-num{display:flex;flex-direction:column;gap:4px;font-size:12px;color:var(--ink-2)}
.jn-num input{width:112px;height:48px;padding:0 10px;border:1px solid var(--line-strong);border-radius:var(--r-2);background:var(--tile);color:var(--ink);font-size:20px;font-weight:600;text-align:center;font-variant-numeric:tabular-nums}
.jn-num input:focus{border-color:var(--brand);box-shadow:0 0 0 3px var(--brand-ring);outline:none}
.jn-num input:disabled{background:var(--tile-2);color:var(--ink-3)}
.pf-dock{display:none}
@media (max-width:1100px){.jn-grid{grid-template-columns:1fr}.jn-grid > aside{position:static}
  .pf-dock{display:flex;align-items:center;gap:12px;position:sticky;bottom:12px;z-index:var(--z-sticky);padding:12px 16px;border-radius:var(--r-2);background:var(--accent-fill);color:var(--accent-fill-ink);text-decoration:none;box-shadow:var(--shadow-pop)}
  .pf-dock strong{margin-inline-start:auto;font-size:var(--fs-h3)}}
@media (max-width:640px){.jn-line{grid-template-columns:1fr}.jn-sk{padding:10px}.jn-num input{width:96px}}
</style>
