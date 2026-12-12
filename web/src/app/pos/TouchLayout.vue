<template>
  <div class="pos-body touch-l">
    <main>
      <div class="touch-top">
        <label class="touch-search" for="pos-scan">
          <UiIcon name="search" :size="20" />
          <input id="pos-scan" data-pos-scan type="text" v-model="q" :placeholder="$t('ابحث أو امسح')" autocomplete="off" @keydown.enter.prevent="fire" />
        </label>
      </div>

      <div class="touch-pills">
        <button type="button" class="touch-pill" :class="{ on: !cat }" @click="pick(null)">{{ $t('الكل') }}</button>
        <button v-for="c in categories" :key="c.id" type="button" class="touch-pill" :class="{ on: cat === c.id }" @click="pick(c.id)">{{ c.name }}</button>
      </div>

      <div v-if="!results.length" class="touch-hint">
        <UiEmpty icon="box" :title="q ? $t('مفيش نتيجة') : $t('اختار قسم')" :text="$t('دوس على القسم فوق، أو ابحث بالاسم.')" />
      </div>
      <div v-else class="touch-cards">
        <button v-for="p in results" :key="p.variant_id" type="button" class="touch-card" @click="$emit('add', p, 1)">
          <ProductThumb :src="p.image_url" :name="p.name" size="lg" />
          <span class="touch-price num">{{ fmtDec(p.price) }}</span>
          <span class="touch-card-body">
            <strong class="truncate">{{ p.name }}</strong>
            <span v-if="p.drug?.ingredient" class="pos-drug truncate">{{ p.drug.ingredient }}<template v-if="p.drug.strength"> {{ p.drug.strength }}</template></span><span v-if="p.drug?.rx || p.drug?.controlled" class="pos-rx">{{ p.drug.controlled ? $t('مراقب') : $t('روشتة') }}</span>
            <span class="caption t-3">{{ p.track_inventory ? $t('متاح {0}', [fmtNum(p.available, 3)]) : p.unit_label }}</span>
          </span>
          <span class="touch-add" aria-hidden="true"><UiIcon name="plus" :size="22" /></span>
        </button>
      </div>
    </main>

    <aside class="pos-pay touch-pay">
      <div class="row between">
        <strong class="touch-title">{{ $t('السلة') }}</strong>
        <span class="touch-count num">{{ totals.count }}</span>
        <div class="grow"></div>
        <UiButton size="sm" @click="$emit('customer')">{{ cart.customer?.name || $t('عميل عابر') }}</UiButton>
      </div>

      <div class="touch-lines">
        <UiEmpty v-if="!cart.lines.length" icon="cart" :title="$t('السلة فاضية')" :text="$t('دوس على الصنف عشان يتضاف.')" />
        <div v-for="(b, i) in totals.lines" :key="b.line.variant_id + i" class="touch-line">
          <span class="grow stack" style="gap:2px;min-width:0">
            <strong class="truncate">{{ b.line.name }}</strong>
            <span v-if="b.line.serials.length" class="caption t-2 mono ltr" style="text-align:start">{{ b.line.serials.join('، ') }}</span>
            <span class="caption t-3"><span class="num">{{ fmtDec(b.line.unit_price) }}</span> {{ perUnit(b.line) }}</span>
          </span>
          <span class="touch-steps">
            <button type="button" :aria-label="$t('إنقاص الكمية')" @click="$emit('qty', { i, qty: step(b.line, -1) })">−</button>
            <!-- a weight can be typed over (1.250 → 1.400); a count is just counted -->
            <input v-if="b.line.allows_decimal" class="num touch-qty touch-qty-in" inputmode="decimal" dir="ltr" :value="fmtNum(b.line.qty, 3)" :aria-label="$t('كمية {0}', [b.line.name])"
                   @focus="($event.target as HTMLInputElement).select()" @change="typed(i, ($event.target as HTMLInputElement))" @keydown.enter.stop.prevent="($event.target as HTMLInputElement).blur()" />
            <span v-else class="num touch-qty">{{ fmtNum(b.line.qty, 3) }}</span>
            <button type="button" :aria-label="$t('زيادة الكمية')" @click="$emit('qty', { i, qty: step(b.line, 1) })">+</button>
          </span>
          <span class="num touch-line-total">{{ fmtDec(b.total) }}</span>
        </div>
      </div>

      <div class="touch-total">
        <span class="row between">
          <span>{{ $t('الإجمالي') }}</span>
          <span class="touch-total-num"><span class="num">{{ fmtDec(totals.total) }}</span> <span class="touch-cur">{{ currencyLabel(currency) }}</span></span>
        </span>
        <span v-if="totals.discount_total" class="caption touch-saved">{{ $t('وفّر {0}', [fmtMoney(totals.discount_total, currency)]) }}<template v-for="p in promos" :key="p.id"> · {{ p.text }}</template><template v-if="allowance"> · {{ allowance.text }}</template></span>
      </div>

      <div class="touch-methods">
        <button v-for="m in methods" :key="m.method" type="button" class="touch-method" :class="{ on: active === m.method }" @click="$emit('pay', m.method)">{{ m.label }}</button>
      </div>

      <div v-if="cart.payments.length" class="pay-rows">
        <label v-for="(p, i) in cart.payments" :key="i" class="pay-row">
          <span class="caption t-3">{{ methodLabel(p.method) }}</span>
          <input class="ui-control num" type="number" min="0" step="0.25" :value="p.amount" @input="$emit('amount', { i, amount: Number(($event.target as HTMLInputElement).value) })" />
        </label>
        <div class="pay-change">
          <span class="caption t-3">{{ remaining > 0 ? $t('الناقص') : $t('الباقي للعميل') }}</span>
          <strong class="num" :class="remaining > 0 ? 't-bad' : 't-ok'">{{ fmtDec(remaining > 0 ? remaining : change) }}</strong>
        </div>
      </div>

      <button type="button" class="touch-pay-btn" :disabled="!cart.lines.length || busy" @click="$emit('complete')">{{ $t('ادفع الآن') }}</button>
      <div class="grid-more">
        <UiButton size="sm" :disabled="!cart.lines.length" @click="$emit('park')">{{ $t('تعليق') }}</UiButton>
        <UiButton size="sm" :disabled="!cart.lines.length" @click="$emit('offer')">{{ $t('عروض') }}</UiButton>
        <UiButton size="sm" :disabled="!cart.lines.length" @click="$emit('discount')">{{ $t('خصم') }}</UiButton>
        <UiButton size="sm" variant="ghost" :disabled="!cart.lines.length" @click="$emit('clear')">{{ $t('إلغاء') }}</UiButton>
      </div>
    </aside>
  </div>
</template>
<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import ProductThumb from '../components/ProductThumb.vue';
import { UiButton, UiIcon, UiEmpty, fmtMoney, fmtNum, fmtDec, currencyLabel } from '../../ui';
import { t } from '../../i18n';

const props = defineProps<{ cart: any; totals: any; paid: number; remaining: number; change: number; boot: any; currency: string; results: any[]; searching: boolean; categories: any[]; busy: boolean; lastAdded: any }>();
const emit = defineEmits(['scan', 'search', 'add', 'select', 'qty', 'remove', 'pay', 'amount', 'customer', 'discount', 'offer', 'park', 'complete', 'clear']);
// what the shop's own rules took — an automatic offer, a tier, a coupon, points — is already folded into
// discount_total, so the cashier's own discount is whatever is left of it
const allowance = computed(() => props.cart.offer?.allowance || null);
const quote = computed(() => props.cart.quote || null);
const promos = computed<any[]>(() => quote.value?.promotions || []);
const priceList = computed(() => quote.value?.price_list || null);
const shopCut = computed(() => (allowance.value?.total || 0) + (quote.value?.promotions_total || 0));
const ownDiscount = computed(() => Math.round((props.totals.discount_total - shopCut.value) * 100) / 100);
const q = ref(''); const cat = ref<string | null>(null);
const methods = [
  { method: 'cash', label: t('كاش') }, { method: 'card', label: t('كارت') },
  { method: 'wallet', label: t('محفظة') }, { method: 'credit', label: t('آجل') },
];
const active = computed(() => props.cart.payments[0]?.method);
const methodLabel = (m: string) => methods.find((x) => x.method === m)?.label || m;
function fire() { emit('scan', q.value); q.value = ''; }
/** «لكل كجم» for what is weighed or measured, «للواحدة» for what is counted */
const perUnit = (l: any) => (l.allows_decimal && l.unit_label ? t('لكل {0}', [l.unit_label]) : t('للواحدة'));
/** − and + move a weight by a quarter (never to nothing), a count by one */
function step(l: any, dir: 1 | -1) {
  if (!l.allows_decimal) return Number(l.qty) + dir;
  return Math.max(0.25, Math.round((Number(l.qty) + dir * 0.25) * 1000) / 1000);
}
function typed(i: number, el: HTMLInputElement) {
  const s = el.value.trim().replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/[٫,]/g, '.');
  const v = Math.round(Number(s) * 1000) / 1000;
  if (Number.isFinite(v) && v > 0) emit('qty', { i, qty: v });
  else el.value = fmtNum(props.cart.lines[i]?.qty ?? 0, 3);
}
function pick(id: string | null) { cat.value = id; emit('search', '', id); }
watch(() => props.categories, (v) => { if (v.length && !props.results.length) emit('search', '', null); }, { immediate: true });
</script>
<style>
.touch-l main{gap:16px;padding:18px 20px}
.touch-search{height:56px;display:flex;align-items:center;gap:12px;padding:0 18px;background:var(--tile);border:1px solid var(--line);border-radius:var(--r-3);color:var(--ink-3)}
.touch-search input{flex:1;min-width:0;border:0;outline:none;background:transparent;color:var(--ink);font-size:17px;font-family:inherit}
.touch-pills{display:flex;gap:10px;flex-wrap:wrap}
.touch-pill{height:50px;padding:0 22px;border:1.5px solid var(--line);border-radius:var(--r-3);background:var(--tile);color:var(--ink);font-size:16px;font-weight:700}
.touch-pill.on{background:var(--brand);color:var(--brand-ink);border-color:var(--brand)}
.touch-cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(168px,1fr));gap:12px}
/* a shorter picture: four or five cuts in a row on a 1366 screen instead of three */
.touch-card .pthumb.lg{aspect-ratio:4/3;font-size:40px}
.touch-card{position:relative;display:flex;flex-direction:column;background:var(--tile);border:1px solid var(--line);border-radius:22px;overflow:hidden;text-align:start;color:var(--ink)}
.touch-card .pthumb.lg{border-radius:0}
.touch-price{position:absolute;top:12px;inset-inline-start:12px;background:var(--brand);color:var(--brand-ink);border-radius:12px;padding:5px 12px;font-size:20px;font-weight:800;transform:rotate(-3deg)}
.touch-card-body{display:flex;flex-direction:column;gap:2px;padding:12px 16px 14px;min-width:0}
.touch-add{position:absolute;inset-inline-end:14px;bottom:14px;width:46px;height:46px;border-radius:50%;background:var(--brand);color:var(--brand-ink);display:grid;place-items:center}
.touch-hint{padding:40px 0}
.touch-pay{width:420px;gap:12px}
.touch-title{font-size:24px;font-family:var(--display)}
.touch-count{width:30px;height:30px;border-radius:50%;background:var(--brand);color:var(--brand-ink);display:grid;place-items:center;font-weight:800;font-size:14px}
.touch-lines{flex:1;min-height:100px;overflow:auto;display:flex;flex-direction:column}
.touch-line{display:flex;align-items:center;gap:10px;padding:12px 0;border-bottom:1px solid var(--line)}
.touch-steps{display:flex;align-items:center;gap:6px}
.touch-steps button{width:44px;height:44px;border-radius:50%;border:1.5px solid var(--line-strong);background:var(--tile);color:var(--ink);font-size:20px}
.touch-qty{min-width:44px;text-align:center;font-size:16px;font-weight:800}
.touch-qty-in{width:72px;height:44px;border:1.5px solid var(--line-strong);border-radius:var(--r-2);background:var(--tile);color:var(--ink);font-family:inherit}
.touch-qty-in:focus{outline:2px solid var(--brand);outline-offset:1px}
.touch-line-total{width:70px;text-align:start;font-size:16px;font-weight:800}
.touch-total{border-radius:20px;background:var(--brand);color:var(--brand-ink);padding:16px 20px;display:flex;flex-direction:column;gap:4px;font-size:16px;font-weight:700}
.touch-total-num{display:flex;align-items:baseline;gap:6px;font-size:40px;font-family:var(--display);line-height:1}
.touch-cur{font-size:15px;font-family:var(--font)}
.touch-saved{opacity:.85}
.touch-methods{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}
.touch-method{height:48px;border:1.5px solid var(--line);border-radius:var(--r-2);background:var(--tile);color:var(--ink);font-size:14px;font-weight:700}
.touch-method.on{border-color:var(--brand);background:var(--brand-soft);color:var(--brand-text)}
.touch-pay-btn{height:68px;border:0;border-radius:20px;background:var(--warn);color:#2E2008;font-size:26px;font-family:var(--display);font-weight:700}
.touch-pay-btn:disabled{opacity:.5}
@media (max-width:1100px){.touch-pay{width:360px}}
</style>
