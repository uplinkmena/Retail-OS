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
      <div v-if="withQty" class="row between">
        <span class="sm">{{ $t('الكمية') }}</span>
        <span class="mp-qty">
          <button type="button" :aria-label="$t('إنقاص الكمية')" @click="qty = Math.max(1, qty - 1)">−</button>
          <strong class="num">{{ qty }}</strong>
          <button type="button" :aria-label="$t('زيادة الكمية')" @click="qty++">+</button>
        </span>
      </div>
      <UiInput v-if="withNote" v-model="note" :placeholder="$t('ملاحظة للمطبخ (اختياري)')" />
    </div>
    <template #footer>
      <UiButton variant="primary" block :disabled="!valid" @click="confirm">{{ $t('ضيف · {0}', [fmtMoney(lineTotal, currency)]) }}</UiButton>
    </template>
  </UiModal>
</template>
<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { UiButton, UiInput, UiModal, fmtMoney, fmtNum } from '../../ui';
import { t } from '../../i18n';

/**
 * Choosing a dish: a size, a sauce, «من غير بصل». The same dialog at the till, at the table and in the
 * customer's app. It only collects option ids — the server adds up the price — but it shows the sum so the
 * person choosing knows what they are choosing.
 */
type Opt = { id: string; name: string; price_delta: number; is_default?: boolean };
type Group = { id: string; name: string; min_select: number; max_select: number; options: Opt[] };
type Pack = { id: string; name: string; factor: number; price: number | null };
const props = withDefaults(defineProps<{ open: boolean; title: string; groups: Group[]; basePrice: number; currency?: string; withQty?: boolean; withNote?: boolean; packs?: Pack[]; baseUnit?: string | null }>(), { currency: 'EGP' });
const emit = defineEmits<{ (e: 'close'): void; (e: 'confirm', v: { ids: string[]; chosen: { id: string; name: string; price: number }[]; delta: number; qty: number; note: string | null; pack: Pack | null; unitPrice: number }): void }>();

const picked = ref(new Set<string>()); const qty = ref(1); const note = ref(''); const packId = ref('');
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
  picked.value = s; qty.value = 1; note.value = ''; packId.value = '';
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
    else if (count(g) >= g.max_select) return;
    s.add(o.id);
  }
  picked.value = s;
}
const chosen = computed(() => props.groups.flatMap((g) => g.options.filter((o) => picked.value.has(o.id)).map((o) => ({ id: o.id, name: o.name, price: Number(o.price_delta) || 0 }))));
const delta = computed(() => Math.round(chosen.value.reduce((n, m) => n + m.price, 0) * 100) / 100);
const valid = computed(() => props.groups.every((g) => !missing(g)));
/** What one base unit costs on this line (a tray's price spread over what it holds), choices included. */
const unitPrice = computed(() => (pack.value ? packPrice(pack.value) / Number(pack.value.factor) : props.basePrice) + delta.value);
const lineTotal = computed(() => Math.round(unitPrice.value * (pack.value ? Number(pack.value.factor) : 1) * qty.value * 100) / 100);
function confirm() { emit('confirm', { ids: chosen.value.map((m) => m.id), chosen: chosen.value, delta: delta.value, qty: qty.value, note: note.value.trim() || null, pack: pack.value, unitPrice: unitPrice.value }); }
</script>
<style>
.mp-group{display:flex;flex-direction:column;gap:8px;padding-bottom:12px;border-bottom:1px solid var(--line)}
.mp-group:last-of-type{border-bottom:0}
.mp-opts{display:flex;flex-wrap:wrap;gap:8px}
.mp-opt{display:flex;align-items:center;gap:8px;min-height:40px;padding:0 14px;border-radius:var(--r-pill);border:1px solid var(--line-strong, var(--line));background:var(--tile);color:var(--ink);font-size:var(--fs-sm);cursor:pointer}
.mp-opt.on{background:var(--brand);border-color:var(--brand);color:var(--brand-ink)}
.mp-qty{display:flex;align-items:center;gap:12px}
.mp-qty button{width:36px;height:36px;border-radius:var(--r-2);border:1px solid var(--line);background:var(--tile-2);color:var(--ink);font-size:18px}
</style>
