<template>
  <UiModal :open="open" :title="title" size="sm" @close="$emit('close')">
    <div class="mp stack">
      <section v-if="packs && packs.length" class="mp-group">
        <header class="row between"><strong class="sm">{{ $t('بيتباع بـ') }}</strong></header>
        <div class="mp-opts">
          <button type="button" class="mp-opt" :class="{ on: !packId }" :aria-pressed="!packId" @click="packId = ''">
            <span>{{ baseUnit || $t('الوحدة') }}</span><span class="num caption" dir="ltr">{{ fmtMoney(basePrice, currency) }}</span>
          </button>
          <button v-for="p in packs" :key="p.id" type="button" class="mp-opt" :class="{ on: packId === p.id }" :aria-pressed="packId === p.id" @click="packId = p.id">
            <span>{{ p.name }} <span class="caption">({{ fmtNum(p.factor, 3) }})</span></span><span class="num caption" dir="ltr">{{ fmtMoney(packPrice(p), currency) }}</span>
          </button>
        </div>
      </section>
      <section v-for="g in groups" :key="g.id" class="mp-group">
        <header class="row between">
          <strong class="sm">{{ g.name }}</strong>
          <span class="caption" :class="missing(g) ? 't-bad' : 't-3'">{{ rule(g) }}</span>
        </header>
        <div class="mp-opts">
          <button v-for="o in g.options" :key="o.id" type="button" class="mp-opt" :class="{ on: picked.has(o.id) }" :aria-pressed="picked.has(o.id)" @click="toggle(g, o)">
            <span>{{ o.name }}</span>
            <span v-if="o.price_delta" class="num caption" dir="ltr">{{ o.price_delta > 0 ? '+' : '' }}{{ fmtMoney(o.price_delta, currency) }}</span>
          </button>
        </div>
      </section>
      <!-- sold by the kilo (or the metre): the weight is typed, with the usual amounts one press away -->
      <!-- Enter adds the item and stops here: the till must not read the same key as «اقفل الفاتورة» once the dialog has closed -->
      <div v-if="withQty && decimalQty" class="mp-weight stack" @keydown.enter.stop.prevent="confirm()">
        <UiField :label="unitLabel ? $t('الكمية ({0})', [unitLabel]) : $t('الكمية')" :error="weightErr">
          <UiInput ref="weightBox" v-model="weightText" class="mp-weight-in num" inputmode="decimal" dir="ltr" autocomplete="off" :placeholder="$t('مثلاً 1.250')" />
        </UiField>
        <div class="mp-chips">
          <button v-if="scaleOn" type="button" class="mp-opt mp-scale" :disabled="reading" @click="fromScale">{{ reading ? $t('بيقرا…') : $t('اقرا الميزان') }}</button>
          <button v-for="c in CHIPS" :key="c.v" type="button" class="mp-opt" :class="{ on: weight === c.v }" @click="weightText = String(c.v)">{{ c.label }}</button>
        </div>
        <p v-if="scaleNote" class="caption" :class="scaleNote.bad ? 't-bad' : 't-2'" role="status">{{ scaleNote.text }}</p>
      </div>
      <div v-else-if="withQty" class="row between">
        <span class="sm">{{ $t('الكمية') }}</span>
        <span class="mp-qty">
          <button type="button" :aria-label="$t('إنقاص الكمية')" @click="qty = Math.max(1, qty - 1)">−</button>
          <strong class="num">{{ qty }}</strong>
          <button type="button" :aria-label="$t('زيادة الكمية')" @click="qty++">+</button>
        </span>
      </div>
      <UiInput v-if="withNote" v-model="note" :placeholder="notePlaceholder || $t('ملاحظة للمطبخ (اختياري)')" />
    </div>
    <template #footer>
      <UiButton variant="primary" block :disabled="!valid" @click="confirm">{{ $t('ضيف · {0}', [fmtMoney(lineTotal, currency)]) }}</UiButton>
    </template>
  </UiModal>
</template>
<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { UiButton, UiField, UiInput, UiModal, fmtMoney, fmtNum } from '../../ui';
import { t } from '../../i18n';
import { SCALE_ERR, readScaleNow, scaleAuto, scaleReady } from '../scale';

/**
 * Choosing a dish: a size, a sauce, «من غير بصل». The same dialog at the till, at the table and in the
 * customer's app. It only collects option ids — the server adds up the price — but it shows the sum so the
 * person choosing knows what they are choosing.
 */
type Opt = { id: string; name: string; price_delta: number; is_default?: boolean };
type Group = { id: string; name: string; min_select: number; max_select: number; options: Opt[] };
type Pack = { id: string; name: string; factor: number; price: number | null };
const props = withDefaults(defineProps<{ open: boolean; title: string; groups: Group[]; basePrice: number; currency?: string; withQty?: boolean; withNote?: boolean; packs?: Pack[]; baseUnit?: string | null;
  /** sold by a unit that takes fractions (كيلو، متر): a weight box instead of − 1 + */
  decimalQty?: boolean; unitLabel?: string | null; notePlaceholder?: string; maxQty?: number | null }>(), { currency: 'EGP' });
const emit = defineEmits<{ (e: 'close'): void; (e: 'confirm', v: { ids: string[]; chosen: { id: string; name: string; price: number }[]; delta: number; qty: number; note: string | null; pack: Pack | null; unitPrice: number }): void }>();

const picked = ref(new Set<string>()); const qty = ref(1); const note = ref(''); const packId = ref('');
const CHIPS = [{ v: 0.25, label: '¼' }, { v: 0.5, label: '½' }, { v: 0.75, label: '¾' }, { v: 1, label: '1' }, { v: 1.5, label: '1½' }, { v: 2, label: '2' }];
const weightText = ref(''); const weightBox = ref<any>(null);
const scaleOn = computed(() => scaleReady()); const reading = ref(false); const scaleNote = ref<{ text: string; bad: boolean } | null>(null);
/** The weight on the scale now, into the box; settling, it tries again for a moment until it is steady. */
async function fromScale() {
  reading.value = true; scaleNote.value = null;
  try {
    for (let i = 0; i < 4; i++) {
      const r = await readScaleNow();
      if ('error' in r) { scaleNote.value = { text: t(SCALE_ERR[r.error] || SCALE_ERR.read_failed), bad: true }; return; }
      if (r.kg <= 0) { scaleNote.value = { text: t('الميزان فاضي. حط الصنف عليه.'), bad: false }; return; }
      weightText.value = String(r.kg);
      if (r.stable) { scaleNote.value = { text: t('من الميزان'), bad: false }; return; }
      scaleNote.value = { text: t('الميزان لسه بيتظبط…'), bad: false };
    }
  } finally { reading.value = false; }
}
/** what was typed, as a number: Arabic digits and a comma are fine; up to three decimals (grams) */
const weight = computed(() => {
  const s = String(weightText.value || '').trim().replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/[٫,]/g, '.');
  if (!/^\d*\.?\d*$/.test(s) || s === '' || s === '.') return 0;
  return Math.round(Number(s) * 1000) / 1000;
});
const weightErr = computed(() => {
  if (!props.decimalQty || weightText.value.trim() === '') return '';
  if (weight.value <= 0) return t('اكتب الكمية بالأرقام، زي 1.250');
  if (props.maxQty != null && weight.value > props.maxQty + 0.0005) return t('المتاح {0} بس', [fmtNum(props.maxQty, 3)]);
  return '';
});
const qtyNow = computed(() => (props.decimalQty ? weight.value : qty.value));
// a tray priced by the shop sells at that price; one without its own price is so many units at the unit price
const packPrice = (p: Pack) => (p.price !== null && p.price !== undefined ? Number(p.price) : props.basePrice * Number(p.factor));
const pack = computed(() => (props.packs || []).find((p) => p.id === packId.value) || null);
watch(() => [props.open, props.groups], () => {
  if (!props.open) return;
  const s = new Set<string>();
  for (const g of props.groups) {
    for (const o of g.options) if (o.is_default) s.add(o.id);
    // a group that must have exactly one answer and offers only one is already answered
    if (g.min_select >= 1 && g.options.length === 1) s.add(g.options[0].id);
  }
  picked.value = s; qty.value = 1; note.value = ''; packId.value = ''; weightText.value = ''; scaleNote.value = null;
  // a scale on the cable: the weight on it now fills the box by itself
  if (props.decimalQty && scaleOn.value && scaleAuto()) fromScale();
  // after the dialog's own focus trap has put the focus on its first button
  if (props.decimalQty) nextTick(() => setTimeout(() => { const el = weightBox.value?.$el; (el?.querySelector?.('input') || el)?.focus?.(); }, 80));
}, { immediate: true });

const count = (g: Group) => g.options.filter((o) => picked.value.has(o.id)).length;
const missing = (g: Group) => count(g) < g.min_select;
function rule(g: Group) {
  if (g.min_select === 1 && g.max_select === 1) return t('اختار واحد');
  if (g.min_select >= 1) return t('اختار من {0} لـ {1}', [g.min_select, g.max_select]);
  return g.max_select === 1 ? t('اختياري') : t('اختياري · لحد {0}', [g.max_select]);
}
function toggle(g: Group, o: Opt) {
  const s = new Set(picked.value);
  if (s.has(o.id)) { if (!(g.max_select === 1 && g.min_select === 1)) s.delete(o.id); }
  else {
    // a single choice replaces the one before it; a multiple one stops at its limit
    if (g.max_select === 1) for (const x of g.options) s.delete(x.id);
    else {
      // «زي ما هي» (the free default) means none of the others: choosing it clears them, choosing another drops it
      const plain = g.options.find((x) => x.is_default && !Number(x.price_delta));
      if (plain && o.id === plain.id) for (const x of g.options) s.delete(x.id);
      else if (plain) s.delete(plain.id);
      if (g.options.filter((x) => s.has(x.id)).length >= g.max_select) return;
    }
    s.add(o.id);
  }
  picked.value = s;
}
const chosen = computed(() => props.groups.flatMap((g) => g.options.filter((o) => picked.value.has(o.id)).map((o) => ({ id: o.id, name: o.name, price: Number(o.price_delta) || 0 }))));
const delta = computed(() => Math.round(chosen.value.reduce((n, m) => n + m.price, 0) * 100) / 100);
const valid = computed(() => props.groups.every((g) => !missing(g)) && (!props.decimalQty || (weight.value > 0 && !weightErr.value)));
/** What one base unit costs on this line (a tray's price spread over what it holds), choices included. */
const unitPrice = computed(() => (pack.value ? packPrice(pack.value) / Number(pack.value.factor) : props.basePrice) + delta.value);
const lineTotal = computed(() => Math.round(unitPrice.value * (pack.value ? Number(pack.value.factor) : 1) * (qtyNow.value || (props.decimalQty ? 0 : 1)) * 100) / 100);
function confirm() { if (!valid.value) return; emit('confirm', { ids: chosen.value.map((m) => m.id), chosen: chosen.value, delta: delta.value, qty: qtyNow.value, note: note.value.trim() || null, pack: pack.value, unitPrice: unitPrice.value }); }
</script>
<style>
.mp-group{display:flex;flex-direction:column;gap:8px;padding-bottom:12px;border-bottom:1px solid var(--line)}
.mp-group:last-of-type{border-bottom:0}
.mp-opts{display:flex;flex-wrap:wrap;gap:8px}
.mp-opt{display:flex;align-items:center;gap:8px;min-height:40px;padding:0 14px;border-radius:var(--r-pill);border:1px solid var(--line-strong, var(--line));background:var(--tile);color:var(--ink);font-size:var(--fs-sm);cursor:pointer}
.mp-opt.on{background:var(--brand);border-color:var(--brand);color:var(--brand-ink)}
.mp-qty{display:flex;align-items:center;gap:12px}
.mp-weight{gap:10px}
.mp-weight-in input,.mp-weight-in{font-size:24px;font-weight:700;text-align:center}
.mp-chips{display:flex;flex-wrap:wrap;gap:8px}
.mp-chips .mp-opt{min-width:56px;justify-content:center;font-weight:700}
.mp-chips .mp-scale{background:var(--brand);color:var(--brand-ink, #fff);border-color:var(--brand)}
.mp-qty button{width:36px;height:36px;border-radius:var(--r-2);border:1px solid var(--line);background:var(--tile-2);color:var(--ink);font-size:18px}
</style>
