<template>
  <div class="pos-body grid-l">
    <nav class="grid-cats" :aria-label="$t('الأقسام')">
      <button type="button" class="grid-cat" :class="{ on: !cat }" @click="pick(null)">{{ $t('الكل') }}</button>
      <button v-for="c in categories" :key="c.id" type="button" class="grid-cat" :class="{ on: cat === c.id }" @click="pick(c.id)">{{ c.name }}</button>
    </nav>

    <main>
      <div class="hstack">
        <label class="grid-search" for="pos-scan">
          <UiIcon name="search" :size="18" />
          <input id="pos-scan" data-pos-scan type="text" v-model="q" :placeholder="$t('ابحث بالاسم أو امسح الباركود')" autocomplete="off" @keydown.enter.prevent="fire" />
          <kbd class="pos-kbd">F2</kbd>
        </label>
        <UiButton icon="barcode" :aria-label="$t('مسح')" :loading="searching" @click="fire" />
      </div>

      <div v-if="!results.length" class="grid-hint">
        <UiEmpty icon="box" :title="q ? $t('مفيش نتيجة') : $t('ابحث عن صنف')" :text="$t('اكتب أول حروف من الاسم، أو امسح الباركود، أو اختار قسم من على الجنب.')" />
      </div>
      <div v-else class="grid-cards">
        <button v-for="p in results" :key="p.variant_id" type="button" class="grid-card" @click="$emit('add', p, 1)">
          <ProductThumb :src="p.image_url" :name="p.name" size="lg" />
          <span class="grid-card-body">
            <span class="sm truncate-2">{{ p.name }}<span v-if="p.variant_name" class="t-2"> — {{ p.variant_name }}</span></span>
            <span v-if="p.drug?.ingredient" class="pos-drug truncate">{{ p.drug.ingredient }}<template v-if="p.drug.strength"> {{ p.drug.strength }}</template></span><span v-if="p.drug?.rx || p.drug?.controlled" class="pos-rx">{{ p.drug.controlled ? $t('مراقب') : $t('روشتة') }}</span>
            <span class="row between">
              <span class="caption t-3">{{ p.track_inventory ? $t('متاح {0}', [fmtNum(p.available, 3)]) : p.unit_label }}</span>
              <strong class="num">{{ fmtDec(p.price) }}</strong>
            </span>
          </span>
        </button>
      </div>
    </main>

    <aside class="pos-pay grid-pay">
      <div class="row between">
        <strong>{{ cart.saleId ? $t('فاتورة معلّقة') : $t('فاتورة جديدة') }}</strong>
        <span class="caption t-3 num">{{ totals.count }} {{ $t('سطر') }}</span>
      </div>

      <button type="button" class="pay-customer" @click="$emit('customer')">
        <span class="pay-avatar">{{ (cart.customer?.name || '؟').charAt(0) }}</span>
        <span class="grow stack" style="gap:1px;text-align:start">
          <strong class="sm">{{ cart.customer?.name || $t('عميل عابر') }}</strong>
          <span class="caption t-3 mono ltr">{{ cart.customer?.phone || '—' }}</span>
        </span>
        <span class="caption t-brand">{{ $t('تغيير') }}</span>
      </button>

      <div class="grid-lines">
        <UiEmpty v-if="!cart.lines.length" icon="cart" :title="$t('السلة فاضية')" :text="$t('دوس على الصنف عشان يتضاف.')" />
        <div v-for="(b, i) in totals.lines" :key="b.line.variant_id + i" class="grid-line" :class="{ on: cart.selected === i }" @click="$emit('select', i)">
          <div class="row between">
            <span class="sm truncate">{{ b.line.name }}</span>
            <span class="num sm">{{ fmtDec(b.total) }}</span>
          </div>
          <div v-if="b.line.serials.length" class="caption t-2 mono ltr" style="text-align:start">{{ b.line.serials.join('، ') }}</div>
          <div class="row between">
            <span class="caption t-3"><span class="num">{{ fmtNum(b.line.qty, 3) }}</span> {{ b.line.unit_label }} × <span class="num">{{ fmtDec(b.line.unit_price) }}</span></span>
            <span class="grid-steps">
              <button type="button" :aria-label="$t('إنقاص الكمية')" @click.stop="$emit('qty', { i, qty: b.line.allows_decimal ? Math.max(0.25, Math.round((b.line.qty - 0.25) * 1000) / 1000) : b.line.qty - 1 })">−</button>
              <button type="button" :aria-label="$t('زيادة الكمية')" @click.stop="$emit('qty', { i, qty: b.line.allows_decimal ? Math.round((b.line.qty + 0.25) * 1000) / 1000 : b.line.qty + 1 })">+</button>
              <button type="button" :aria-label="$t('حذف السطر')" @click.stop="$emit('remove', i)"><UiIcon name="trash" :size="14" /></button>
            </span>
          </div>
        </div>
      </div>

      <div class="grid-totals">
        <div class="row between sm"><span class="t-3">{{ $t('المجموع') }}</span><span class="num">{{ fmtDec(totals.subtotal + totals.tax_total + totals.discount_total) }}</span></div>
        <div v-if="ownDiscount" class="row between sm t-ok"><span>{{ $t('الخصم') }}</span><span class="num">−{{ fmtDec(ownDiscount) }}</span></div>
        <div v-for="p in promos" :key="p.id" class="row between sm t-ok"><span>{{ p.text }}</span><span class="num">−{{ fmtDec(p.amount) }}</span></div>
        <div v-if="allowance" class="row between sm t-ok"><span>{{ allowance.text }}</span><span class="num">−{{ fmtDec(allowance.total) }}</span></div>
        <div v-if="priceList" class="row between sm"><span class="t-3">{{ $t('قائمة الأسعار') }}</span><span>{{ priceList.name }}</span></div>
        <div v-if="cart.pricing" class="row between sm t-3"><span>{{ $t('بيراجع العروض…') }}</span></div>
        <div v-if="boot.tax.enabled" class="row between sm"><span class="t-3">{{ $t('الضريبة') }}</span><span class="num">{{ fmtDec(totals.tax_total) }}</span></div>
        <div class="row between grid-grand"><strong>{{ $t('الإجمالي') }}</strong><strong class="num">{{ fmtDec(totals.total) }}</strong></div>
      </div>

      <div class="grid-methods">
        <button v-for="m in methods" :key="m.method" type="button" class="grid-method" :class="{ on: active === m.method }" @click="$emit('pay', m.method)">{{ m.label }}</button>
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

      <UiButton variant="primary" block :loading="busy" :disabled="!cart.lines.length" @click="$emit('complete')">
        {{ $t('ادفع {0}', [fmtMoney(totals.total, currency)]) }}
      </UiButton>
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
import { UiButton, UiIcon, UiEmpty, fmtMoney, fmtNum, fmtDec } from '../../ui';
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
function pick(id: string | null) { cat.value = id; emit('search', '', id); }
// the grid is a browsing screen: it shows the shelf as soon as it opens
watch(() => props.categories, (v) => { if (v.length && !props.results.length) emit('search', '', cat.value); }, { immediate: true });
</script>
<style>
.grid-l .grid-cats{width:200px;flex:none;display:flex;flex-direction:column;gap:2px;padding:14px 10px;border-inline-end:1px solid var(--line);overflow:auto}
.grid-cat{display:flex;align-items:center;height:42px;padding:0 14px;border-radius:var(--r-2);color:var(--ink-2);font-size:var(--fs-sm);text-align:start}
.grid-cat:hover{background:var(--tile-2);color:var(--ink)}
.grid-cat.on{background:var(--brand);color:var(--brand-ink);font-weight:600}
.grid-search{flex:1;height:46px;display:flex;align-items:center;gap:10px;padding:0 14px;background:var(--tile);border:1px solid var(--line);border-radius:var(--r-2);color:var(--ink-3)}
.grid-search input{flex:1;min-width:0;border:0;outline:none;background:transparent;color:var(--ink);font-size:15px;font-family:inherit}
.grid-cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:14px}
.grid-card{display:flex;flex-direction:column;gap:8px;padding:8px;background:var(--tile);border:1px solid var(--line);border-radius:var(--r-3);text-align:start;color:var(--ink)}
.grid-card:hover{border-color:var(--brand)}
.grid-card-body{display:flex;flex-direction:column;gap:4px;padding:0 2px 2px}
.grid-hint{padding:40px 0}
.grid-pay{width:400px}
.grid-lines{flex:1;min-height:80px;display:flex;flex-direction:column;gap:2px;overflow:auto}
.grid-line{display:flex;flex-direction:column;gap:3px;padding:10px 8px;border-bottom:1px dashed var(--line);border-radius:var(--r-1);cursor:pointer}
.grid-line.on{background:var(--brand-soft);border-bottom-color:transparent}
.grid-steps{display:flex;align-items:center;gap:4px}
.grid-steps button{width:30px;height:30px;border:1px solid var(--line);border-radius:var(--r-1);color:var(--ink-2);font-size:15px}
.grid-steps button:hover{border-color:var(--line-strong);color:var(--ink)}
.grid-totals{display:flex;flex-direction:column;gap:6px;padding-top:12px;border-top:1px solid var(--line)}
.grid-grand strong:last-child{font-size:24px}
.grid-methods{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}
.grid-method{height:44px;border:1px solid var(--line);border-radius:var(--r-2);background:var(--tile-2);color:var(--ink-2);font-size:var(--fs-sm)}
.grid-method.on{border-color:var(--brand);background:var(--brand-soft);color:var(--brand-text);font-weight:600}
.truncate-2{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
@media (max-width:1100px){.grid-l .grid-cats{display:none}.grid-pay{width:340px}}
</style>
