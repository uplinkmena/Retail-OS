<template>
  <div class="pos-body scan">
    <main class="scan-main">
      <!-- quick sale: the amount and Enter closes and prints (F9/F10/F11: paid by card, wallet, account); «+» adds it and waits for
           another amount in the same invoice; ↑ ↓ change the department -->
      <template v-if="quick">
        <div v-if="quick.depts.length > 1" class="quick-depts" role="radiogroup" :aria-label="$t('القسم')">
          <button v-for="d in quick.depts" :key="d.code" type="button" role="radio" class="quick-dept" :class="{ on: d.code === quick.dept }" :aria-checked="d.code === quick.dept" @click="$emit('quick-dept', d.code); focusBox()">
            <span class="quick-dept-n num">{{ d.code }}</span>{{ d.name }}
          </button>
        </div>
        <label class="scan-bar quick-bar" :for="'pos-scan'">
          <span class="quick-name">{{ deptName }}</span>
          <input id="pos-scan" ref="box" data-pos-scan type="text" inputmode="decimal" v-model="code" :placeholder="$t('اكتب المبلغ')" autocomplete="off" :aria-label="$t('المبلغ')"
            @keydown.enter.prevent="fireQuick(true)" @keydown="plusKey" @keydown.esc="escAmount" @keydown.up.prevent="$emit('quick-dept', -1)" @keydown.down.prevent="$emit('quick-dept', 1)" />
          <kbd class="pos-kbd">Enter</kbd>
        </label>
        <p class="caption t-3 quick-help">{{ cart.lines.length ? $t('Enter: الفاتورة تتقفل وتطبع. أو اكتب مبلغ تاني ودوس + عشان يدخل في نفس الفاتورة.') : $t('اكتب المبلغ ودوس Enter: الفاتورة تتقفل وتطبع على طول. فيها أكتر من مبلغ؟ دوس + بعد كل مبلغ.') }}<template v-if="quick.depts.length > 1"> {{ $t('↑ و↓ يغيّروا القسم.') }}</template></p>
      </template>
      <label v-else class="scan-bar" :for="'pos-scan'">
        <UiIcon name="barcode" :size="24" />
        <input id="pos-scan" ref="box" data-pos-scan type="text" v-model="code" :placeholder="$t('امسح الباركود أو اكتب اسم الصنف أو كوده')" autocomplete="off" @keydown.enter.prevent="fire" />
        <kbd class="pos-kbd">F2</kbd>
      </label>

      <p v-if="lastAdded" class="scan-added"><UiIcon name="check" :size="16" />{{ $t('اتضاف: {0}', [lastAdded.name]) }}</p>

      <div v-if="results.length" class="scan-hits">
        <button v-for="r in results.slice(0, 6)" :key="r.variant_id" type="button" class="scan-hit" @click="$emit('add', r, 1)">
          <span class="grow">{{ r.name }}<span v-if="r.variant_name" class="t-2"> — {{ r.variant_name }}</span><span v-if="r.drug?.ingredient" class="pos-drug">{{ r.drug.ingredient }}<template v-if="r.drug.strength"> {{ r.drug.strength }}</template></span><span v-if="r.drug?.rx || r.drug?.controlled" class="pos-rx">{{ r.drug.controlled ? $t('مراقب') : $t('روشتة') }}</span></span>
          <span class="caption t-3">{{ $t('متاح {0}', [fmtNum(r.available, 3)]) }}</span>
          <span class="num">{{ fmtMoney(r.price, currency) }}</span>
        </button>
      </div>

      <div class="scan-table" role="table">
        <div class="scan-row head" role="row">
          <span>#</span><span>{{ $t('الصنف') }}</span><span>{{ $t('الكمية') }}</span><span>{{ $t('سعر الوحدة') }}</span><span>{{ $t('الإجمالي') }}</span><span></span>
        </div>
        <div v-if="!cart.lines.length" class="scan-empty">
          <UiEmpty icon="cart" :title="$t('السلة فاضية')" :text="$t('امسح أول صنف، أو اكتب اسمه في الخانة فوق.')" />
        </div>
        <div v-for="(b, i) in totals.lines" :key="b.line.variant_id + i" class="scan-row" :class="{ on: cart.selected === i }" role="row" @click="$emit('select', i)">
          <span class="num t-3 sm">{{ i + 1 }}</span>
          <span class="scan-name">
            <ProductThumb :src="b.line.thumb" :name="b.line.name" size="sm" />
            <span class="stack" style="gap:0;min-width:0">
              <strong class="sm truncate">{{ b.line.name }}</strong>
              <span class="caption t-3">
                <template v-if="b.line.serials.length"><span class="mono ltr">{{ b.line.serials.join('، ') }}</span></template>
                <template v-else-if="b.discount">{{ $t('خصم {0}', [fmtMoney(b.discount, currency)]) }}</template>
                <template v-else>{{ b.line.unit_label }}</template>
              </span>
            </span>
          </span>
          <span v-if="cart.selected === i" class="scan-qty">
            <button type="button" :aria-label="$t('إنقاص الكمية')" @click.stop="$emit('qty', { i, qty: b.line.qty - 1 })">−</button>
            <input class="num" type="number" min="0" :step="b.line.allows_decimal ? '0.001' : '1'" :value="b.line.qty" @click.stop @change="$emit('qty', { i, qty: Number(($event.target as HTMLInputElement).value) })" />
            <button type="button" :aria-label="$t('زيادة الكمية')" @click.stop="$emit('qty', { i, qty: b.line.qty + 1 })">+</button>
          </span>
          <span v-else class="sm"><span class="num">{{ fmtNum(b.line.qty, 3) }}</span> <span class="caption t-3">{{ b.line.unit_label }}</span></span>
          <span class="num t-2">{{ fmtDec(b.line.unit_price) }}</span>
          <span class="num scan-total">{{ fmtDec(b.total) }}</span>
          <button type="button" class="scan-x" :aria-label="$t('حذف السطر')" @click.stop="$emit('remove', i)"><UiIcon name="close" :size="14" /></button>
        </div>
      </div>
    </main>

    <aside class="pos-pay">
      <button type="button" class="pay-customer" @click="$emit('customer')">
        <span class="pay-avatar">{{ (cart.customer?.name || '؟').charAt(0) }}</span>
        <span class="grow stack" style="gap:1px;text-align:start">
          <strong class="sm">{{ cart.customer?.name || $t('عميل عابر') }}</strong>
          <span class="caption t-3 mono ltr">{{ cart.customer?.phone || '—' }}</span>
        </span>
        <span v-if="Number(cart.customer?.balance) > 0" class="caption t-bad">{{ fmtMoney(cart.customer.balance, currency) }}</span>
        <kbd class="pos-kbd">F4</kbd>
      </button>

      <div class="pay-due">
        <span class="caption t-3">{{ $t('المطلوب') }}</span>
        <span class="pay-amount"><span class="num">{{ fmtDec(totals.total) }}</span> <span class="pay-cur">{{ currencyLabel(currency) }}</span></span>
      </div>

      <div class="pay-sum">
        <span><span class="t-3">{{ $t('السطور') }}</span><span class="num">{{ totals.count }}</span></span>
        <span><span class="t-3">{{ $t('المجموع') }}</span><span class="num">{{ fmtDec(totals.subtotal + totals.tax_total + totals.discount_total) }}</span></span>
        <span v-if="boot.tax.enabled"><span class="t-3">{{ $t('الضريبة') }}</span><span class="num">{{ fmtDec(totals.tax_total) }}</span></span>
        <span v-if="ownDiscount"><span class="t-3">{{ $t('الخصم') }}</span><span class="num t-ok">−{{ fmtDec(ownDiscount) }}</span></span>
        <span v-for="p in promos" :key="p.id"><span class="t-3">{{ p.text }}</span><span class="num t-ok">−{{ fmtDec(p.amount) }}</span></span>
        <span v-if="allowance"><span class="t-3">{{ allowance.text }}</span><span class="num t-ok">−{{ fmtDec(allowance.total) }}</span></span>
        <span v-if="priceList"><span class="t-3">{{ $t('قائمة') }}</span><span class="sm">{{ priceList.name }}</span></span>
        <span v-if="cart.pricing"><span class="t-3">{{ $t('بيراجع العروض…') }}</span></span>
      </div>

      <div class="pay-methods" role="radiogroup" :aria-label="$t('طريقة الدفع')">
        <button v-for="k in methods" :key="k.method" type="button" class="pay-method" :class="{ on: active === k.method }" role="radio" :aria-checked="active === k.method" @click="$emit('pay', k.method)">
          <UiIcon :name="k.icon" :size="22" /><span>{{ k.label }}</span><kbd class="pos-kbd">{{ k.key }}</kbd>
        </button>
      </div>
      <div class="pay-extras">
        <button type="button" class="pay-extra" @click="$emit('offer')"><UiIcon name="tag" :size="15" /><span>{{ $t('عروض') }}</span><kbd class="pos-kbd">F3</kbd></button>
        <button type="button" class="pay-extra" @click="$emit('discount')"><UiIcon name="percent" :size="15" /><span>{{ $t('خصم') }}</span><kbd class="pos-kbd">F6</kbd></button>
        <button type="button" class="pay-extra" @click="$emit('park')"><UiIcon name="pause" :size="15" /><span>{{ $t('تعليق') }}</span><kbd class="pos-kbd">F7</kbd></button>
      </div>

      <div v-if="cart.payments.length" class="pay-rows">
        <label v-for="(p, i) in cart.payments" :key="i" class="pay-row">
          <span class="caption t-3">{{ methodLabel(p.method) }}</span>
          <input class="ui-control num" type="number" min="0" step="0.25" :value="p.amount" @input="$emit('amount', { i, amount: Number(($event.target as HTMLInputElement).value) })" />
        </label>
      </div>

      <div class="pay-change">
        <span class="caption t-3">{{ remaining > 0 ? $t('الناقص') : $t('الباقي للعميل') }}</span>
        <strong class="num" :class="remaining > 0 ? 't-bad' : 't-ok'">{{ fmtDec(remaining > 0 ? remaining : change) }}</strong>
      </div>

      <div class="grow"></div>
      <UiButton variant="primary" block :loading="busy" :disabled="!cart.lines.length" @click="$emit('complete')">
        {{ $t('إنهاء البيع') }} <kbd class="pos-kbd">Enter</kbd>
      </UiButton>
      <UiButton variant="ghost" block :disabled="!cart.lines.length" @click="$emit('clear')">{{ $t('إلغاء الفاتورة') }}</UiButton>
    </aside>
  </div>
</template>
<script setup lang="ts">
import { computed, ref } from 'vue';
import ProductThumb from '../components/ProductThumb.vue';
import { UiButton, UiIcon, UiEmpty, fmtMoney, fmtNum, fmtDec, currencyLabel } from '../../ui';
import { t } from '../../i18n';

const props = defineProps<{ cart: any; totals: any; paid: number; remaining: number; change: number; boot: any; currency: string; results: any[]; searching: boolean; categories: any[]; busy: boolean; lastAdded: any;
  /** quick sale on this till: its departments and the one the next amount goes to */
  quick?: { depts: { code: string; name: string }[]; dept: string } | null }>();
const emit = defineEmits(['scan', 'search', 'add', 'select', 'qty', 'remove', 'pay', 'amount', 'customer', 'discount', 'offer', 'park', 'complete', 'clear', 'quick', 'quick-dept']);
// what the shop's own rules took — an automatic offer, a tier, a coupon, points — is already folded into
// discount_total, so the cashier's own discount is whatever is left of it
const allowance = computed(() => props.cart.offer?.allowance || null);
const quote = computed(() => props.cart.quote || null);
const promos = computed<any[]>(() => quote.value?.promotions || []);
const priceList = computed(() => quote.value?.price_list || null);
const shopCut = computed(() => (allowance.value?.total || 0) + (quote.value?.promotions_total || 0));
const ownDiscount = computed(() => Math.round((props.totals.discount_total - shopCut.value) * 100) / 100);
const code = ref(''); const box = ref<HTMLInputElement | null>(null);
const methods = [
  { method: 'cash', label: t('كاش'), key: 'F8', icon: 'cash' }, { method: 'card', label: t('كارت'), key: 'F9', icon: 'card' },
  { method: 'wallet', label: t('محفظة'), key: 'F10', icon: 'wallet' }, { method: 'credit', label: t('آجل'), key: 'F11', icon: 'book' },
];
const active = computed(() => props.cart.payments[0]?.method);
const methodLabel = (m: string) => methods.find((x) => x.method === m)?.label || m;
function fire() { emit('scan', code.value); code.value = ''; }
/** Enter (close) puts the amount in and closes the sale; «+» puts it in and waits for another amount in the same invoice. */
function fireQuick(close: boolean) { emit('quick', code.value, close); code.value = ''; }
function plusKey(e: KeyboardEvent) { if (e.key === '+') { e.preventDefault(); fireQuick(false); } }
/** Esc with an amount typed empties the box and stops there; with the box empty the till decides (a new invoice, or leave). */
function escAmount(e: KeyboardEvent) { if (code.value) { e.preventDefault(); e.stopPropagation(); code.value = ''; } }
const deptName = computed(() => props.quick?.depts.find((d) => d.code === props.quick?.dept)?.name || props.quick?.depts[0]?.name || '');
function focusBox() { box.value?.focus(); }
</script>
<style>
.pos-pay{width:440px;flex:none;display:flex;flex-direction:column;gap:14px;padding:16px;background:var(--tile);border-inline-start:1px solid var(--line)}
.scan-bar{height:60px;flex:none;display:flex;align-items:center;gap:12px;padding:0 16px;background:var(--tile);border:2px solid var(--brand);border-radius:var(--r-2);color:var(--brand-text)}
.quick-bar{height:76px}
.quick-bar input{font-size:30px;font-weight:700;font-family:var(--mono);direction:ltr;text-align:left}
.quick-bar input:placeholder-shown{font-family:var(--font);font-weight:400;font-size:20px;direction:rtl;text-align:right}
.quick-name{flex:none;max-width:40%;padding:6px 12px;border-radius:var(--r-pill);background:var(--brand-soft);color:var(--ink);font-weight:700;font-size:var(--fs-sm);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.quick-depts{display:flex;flex-wrap:wrap;gap:8px}
.quick-dept{display:inline-flex;align-items:center;gap:8px;min-height:40px;padding:0 14px;border:1.5px solid var(--line);border-radius:var(--r-pill);background:var(--tile);color:var(--ink-2);font-size:var(--fs-sm);font-weight:600}
.quick-dept.on{border-color:var(--brand);background:var(--brand-soft);color:var(--ink)}
.quick-dept-n{display:inline-grid;place-items:center;width:22px;height:22px;border-radius:50%;background:var(--tile-2);font-size:12px}
.quick-dept.on .quick-dept-n{background:var(--brand);color:var(--brand-ink)}
.quick-help{margin:-4px 0 0}
.scan-bar input{flex:1;min-width:0;border:0;outline:none;background:transparent;color:var(--ink);font-size:17px;font-family:inherit}
.scan-added{display:flex;align-items:center;gap:8px;color:var(--ok);font-size:var(--fs-sm)}
.scan-hits{display:flex;flex-direction:column;gap:4px;padding:8px;background:var(--tile);border:1px solid var(--line);border-radius:var(--r-2)}
.scan-hit{display:flex;align-items:center;gap:12px;padding:8px 10px;border-radius:var(--r-1);color:var(--ink);text-align:start}
.scan-hit:hover{background:var(--tile-2)}
.scan-table{display:flex;flex-direction:column}
.scan-row{display:grid;grid-template-columns:36px minmax(0,1fr) 150px 110px 110px 28px;align-items:center;gap:10px;min-height:56px;padding:0 10px;border-radius:var(--r-2);border-bottom:1px solid var(--line);cursor:pointer}
.scan-row.head{min-height:34px;font-size:var(--fs-caption);color:var(--ink-3);border-radius:0;cursor:default}
.scan-row.on{background:var(--brand-soft);border-bottom-color:transparent}
.scan-name{display:flex;align-items:center;gap:10px;min-width:0}
.scan-total{font-size:15px;font-weight:700}
.scan-qty{display:flex;align-items:center;gap:6px}
.scan-qty button{width:30px;height:30px;border:1px solid var(--line-strong);border-radius:var(--r-1);background:var(--tile);color:var(--ink);font-size:16px}
.scan-qty input{width:64px;height:30px;text-align:center;border:1.5px solid var(--brand);border-radius:var(--r-1);background:var(--ground);color:var(--ink)}
.scan-x{color:var(--ink-3)}
.scan-x:hover{color:var(--bad)}
.scan-empty{padding:32px 0}
@media (max-width:1100px){.pos-pay{width:360px}.scan-row{grid-template-columns:28px minmax(0,1fr) 120px 90px 90px 24px}}
/* on a phone the cart is a list of two-line cards: the name and what it comes to, then how many at what price (six columns leave the name no room) */
@media (max-width:700px){
  .scan-row.head{display:none}
  .scan-row{grid-template-columns:minmax(0,1fr) auto 32px;grid-template-areas:"name total x" "qty price x";gap:6px 10px;padding:10px;min-height:0;align-items:center}
  .scan-row > :nth-child(1){display:none}
  .scan-row > .scan-name{grid-area:name}
  .scan-row > :nth-child(3){grid-area:qty}
  .scan-row > :nth-child(4){grid-area:price;text-align:end;font-size:var(--fs-sm)}
  .scan-row > .scan-total{grid-area:total;text-align:end}
  .scan-row > .scan-x{grid-area:x;width:32px;height:44px;display:grid;place-items:center}
  .scan-qty button{width:40px;height:40px}
  .scan-qty input{height:40px}
}
</style>
