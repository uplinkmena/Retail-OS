<template>
  <div class="stack lg">
    <h1 class="sh-h1">{{ $t('السلة') }}</h1>

    <UiEmpty v-if="!cart.lines.length" icon="cart" :title="$t('السلة فاضية')" :text="$t('ضيف اللي إنت عايزه ورجع هنا.')">
      <UiButton variant="primary" :to="`/s/${slug}`">{{ $t('ابدأ التسوق') }}</UiButton>
    </UiEmpty>

    <template v-else>
      <div class="stack sm-gap">
        <div v-for="l in cart.lines" :key="l.key || l.variant_id" class="sh-card">
          <ProductThumb :src="l.image_url" :name="l.name" size="sm" />
          <div class="grow stack" style="gap:6px;min-width:0">
            <strong class="sm truncate">{{ l.name }}</strong>
            <span class="caption t-3 num">{{ fmtMoney(l.price, currency) }}</span>
            <div class="row between">
              <div class="sh-qty">
                <button type="button" :aria-label="$t('إنقاص الكمية')" @click="setQty(l.key || l.variant_id, Number(l.qty) - 1)">−</button>
                <span class="num">{{ fmtNum(l.qty, 2) }}</span>
                <button type="button" :aria-label="$t('زيادة الكمية')" @click="setQty(l.key || l.variant_id, Number(l.qty) + 1)">+</button>
              </div>
              <strong class="num">{{ fmtMoney(lineGross(l), currency) }}</strong>
            </div>
          </div>
        </div>
      </div>

      <section class="panel">
        <div class="panel-head"><h2>{{ $t('الاستلام') }}</h2></div>
        <div class="panel-body stack">
          <div class="row">
            <UiButton v-if="shop?.pickup" :variant="type === 'pickup' ? 'primary' : 'outline'" icon="store" @click="type = 'pickup'">{{ $t('أستلم من الفرع') }}</UiButton>
            <UiButton v-if="shop?.delivery" :variant="type === 'delivery' ? 'primary' : 'outline'" icon="truck" @click="type = 'delivery'">{{ $t('وصّلولي') }}</UiButton>
          </div>

          <UiField v-if="type === 'pickup' && branches.length > 1" :label="$t('الفرع')" v-slot="x">
            <UiSelect :id="x.id" v-model="branchId" :options="branchOptions" />
          </UiField>
          <p v-else-if="type === 'pickup' && branch" class="caption t-3">{{ branch.name }}<template v-if="branch.address"> — {{ branch.address }}</template></p>

          <template v-if="type === 'delivery'">
            <UiAlert v-if="!shopper" tone="info">{{ $t('عشان نعرف نوصّلك، سجّل دخولك بكود واتساب الأول.') }}</UiAlert>
            <template v-else>
              <UiField :label="$t('العنوان')" v-slot="x">
                <UiSelect v-if="addresses.length" :id="x.id" v-model="addressId" :options="addressOptions" />
                <p v-else class="caption t-3">{{ $t('مفيش عناوين محفوظة.') }}</p>
              </UiField>
              <UiButton size="sm" variant="ghost" icon="plus" @click="addrOpen = true">{{ $t('عنوان جديد') }}</UiButton>
            </template>
          </template>

          <UiField :label="$t('ملاحظة للمحل')" v-slot="x"><UiInput :id="x.id" v-model="note" :placeholder="$t('مثال: من غير بصل')" /></UiField>
        </div>
      </section>

      <section class="panel">
        <div class="panel-head"><h2>{{ $t('الحساب') }}</h2></div>
        <div class="panel-body">
          <UiAlert v-if="priceErr" tone="warning">{{ priceErr }}</UiAlert>
          <dl v-else class="kv">
            <dt>{{ $t('البضاعة') }}</dt><dd class="num">{{ fmtMoney(priced ? Number(priced.goods) + Number(priced.promotions_total || 0) : goods, currency) }}</dd>
            <template v-for="p in priced?.promotions || []" :key="p.id"><dt class="t-ok">{{ p.text }}</dt><dd class="num t-ok">− {{ fmtMoney(p.amount, currency) }}</dd></template>
            <template v-if="priced?.price_list"><dt>{{ $t('أسعارك') }}</dt><dd>{{ priced.price_list.name }}</dd></template>
            <template v-if="type === 'delivery'"><dt>{{ $t('التوصيل') }}</dt><dd class="num">{{ priced ? fmtMoney(priced.delivery_fee, currency) : '—' }}</dd></template>
            <dt>{{ $t('الإجمالي') }}</dt><dd class="num"><strong>{{ priced ? fmtMoney(priced.total, currency) : '—' }}</strong></dd>
          </dl>
        </div>
      </section>

      <div class="sh-bar">
        <UiButton v-if="!shopper" variant="primary" block :to="`/s/${slug}/login?next=${encodeURIComponent(`/s/${slug}/cart`)}`">{{ $t('سجّل دخولك عشان تكمّل') }}</UiButton>
        <UiButton v-else variant="primary" block :loading="busy" :disabled="!canOrder" @click="place">{{ $t('اطلب دلوقتي') }}</UiButton>
      </div>
    </template>

    <UiModal :open="addrOpen" :title="$t('عنوان جديد')" size="sm" @close="addrOpen = false">
      <div class="stack">
        <UiField :label="$t('المنطقة')" required v-slot="x"><UiSelect :id="x.id" v-model="addr.zone_id" :options="zoneOptions" /></UiField>
        <UiField :label="$t('الشارع')" required v-slot="x"><UiInput :id="x.id" v-model="addr.street" /></UiField>
        <div class="form-grid">
          <UiField :label="$t('العمارة')" v-slot="x"><UiInput :id="x.id" v-model="addr.building" /></UiField>
          <UiField :label="$t('الدور')" v-slot="x"><UiInput :id="x.id" v-model="addr.floor" /></UiField>
          <UiField :label="$t('الشقة')" v-slot="x"><UiInput :id="x.id" v-model="addr.flat" /></UiField>
        </div>
        <UiField :label="$t('علامة مميزة')" :hint="$t('اللي المندوب هيدوّر عليه.')" v-slot="x"><UiInput :id="x.id" v-model="addr.landmark" /></UiField>
      </div>
      <template #footer>
        <UiButton variant="primary" :loading="busy" :disabled="!addr.street.trim() || !addr.zone_id" @click="saveAddress">{{ $t('حفظ') }}</UiButton>
        <UiButton variant="ghost" @click="addrOpen = false">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import ProductThumb from '../../app/components/ProductThumb.vue';
import { UiAlert, UiButton, UiEmpty, UiField, UiInput, UiModal, UiSelect, fmtMoney, fmtNum, toast } from '../../ui';
import { api, errText } from '../../api';
import { add, cart, clearCart, goods, setQty, shop, shopper, slug } from '../store';
import { t } from '../../i18n';

const router = useRouter(); const route = useRoute();
const type = ref<'delivery' | 'pickup'>(shop.value?.pickup ? 'pickup' : 'delivery');
const branchId = ref(shop.value?.branches?.[0]?.id || '');
const addresses = ref<any[]>([]); const addressId = ref('');
const note = ref(''); const priced = ref<any>(null); const priceErr = ref(''); const busy = ref(false);
const addrOpen = ref(false);
const addr = reactive({ zone_id: '', street: '', building: '', floor: '', flat: '', landmark: '' });

const currency = computed(() => shop.value?.currency || 'EGP');
const branches = computed(() => shop.value?.branches || []);
const branch = computed(() => branches.value.find((b: any) => b.id === branchId.value) || branches.value[0]);
const branchOptions = computed(() => branches.value.map((b: any) => ({ value: b.id, label: b.name })));
const zoneOptions = computed(() => (shop.value?.zones || []).map((z: any) => ({ value: z.id, label: `${z.name} — ${fmtMoney(z.fee, currency.value)}` })));
const addressOptions = computed(() => addresses.value.map((a) => ({ value: a.id, label: `${a.street}${a.landmark ? ' · ' + a.landmark : ''}${a.zone_name ? ' — ' + a.zone_name : ''}` })));
const canOrder = computed(() => !!priced.value && !!branchId.value && (type.value === 'pickup' || !!addressId.value) && shop.value?.accepting);

async function loadMine() {
  if (!shopper.value) return;
  try { const r = await api.get(`/api/v1/shop/${slug.value}/me`); addresses.value = r.addresses; addressId.value = r.addresses.find((a: any) => a.is_default)?.id || r.addresses[0]?.id || ''; }
  catch { addresses.value = []; }
}
/**
 * A line at the price this customer actually pays — their wholesale price when they have one — before any
 * offer; the offers are listed underneath on their own, so every piastre on the bill has a line saying why.
 */
function lineGross(l: any) {
  const q = (priced.value?.lines || []).find((x: any) => x.variant_id === l.variant_id);
  return q ? Number(q.unit_price) * Number(l.qty) : Number(l.qty) * Number(l.price);
}
async function reprice() {
  priceErr.value = ''; priced.value = null;
  if (!cart.lines.length) return;
  const zone = addresses.value.find((a) => a.id === addressId.value)?.zone_id || null;
  if (type.value === 'delivery' && !zone) return;
  try {
    priced.value = await api.post(`/api/v1/shop/${slug.value}/price`, {
      type: type.value, zone_id: zone, branch_id: type.value === 'pickup' ? branchId.value || null : null,
      lines: cart.lines.map((l) => ({ variant_id: l.variant_id, qty: Number(l.qty), modifiers: l.modifiers?.length ? l.modifiers.map((m) => m.id) : undefined })),
    });
  } catch (e) { priceErr.value = errText(e); }
}
async function saveAddress() {
  busy.value = true;
  try {
    const r = await api.post(`/api/v1/shop/${slug.value}/addresses`, {
      zone_id: addr.zone_id, street: addr.street.trim(), building: addr.building.trim() || null,
      floor: addr.floor.trim() || null, flat: addr.flat.trim() || null, landmark: addr.landmark.trim() || null,
    });
    await loadMine(); addressId.value = r.id; addrOpen.value = false;
    Object.assign(addr, { zone_id: '', street: '', building: '', floor: '', flat: '', landmark: '' });
    reprice();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
// a basket that came back from a WhatsApp chat carries its chat, so the order is tied back to it
const chatKey = () => `ros.shop.chat.${slug.value}`;
function chatId() { try { return localStorage.getItem(chatKey()) || null; } catch { return null; } }
function forgetChat() { try { localStorage.removeItem(chatKey()); } catch { /* nothing kept */ } }
async function place() {
  busy.value = true;
  try {
    const r = await api.post(`/api/v1/shop/${slug.value}/orders`, {
      type: type.value, branch_id: branchId.value,
      address_id: type.value === 'delivery' ? addressId.value : null,
      note: note.value.trim() || null,
      lines: cart.lines.map((l) => ({ variant_id: l.variant_id, qty: Number(l.qty), modifiers: l.modifiers?.length ? l.modifiers.map((m) => m.id) : undefined })),
      chat_id: chatId(),
    });
    clearCart(); forgetChat();
    toast.success(t('استلمنا طلبك 🌟'));
    router.push(`/s/${slug.value}/orders/${r.order.id}`);
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
// a quantity matters as much as a line does now: "buy two get one" is decided by it
let repriceTimer: any;
watch([type, addressId, branchId, () => cart.lines.map((l) => `${l.variant_id}:${l.qty}`).join('|')], () => {
  clearTimeout(repriceTimer);
  repriceTimer = setTimeout(reprice, 300);
});
/**
 * The weekly message links straight here with a basket on it. Filling the cart from it is one tap for the
 * customer and still a fresh price for every line: the basket only remembers what and how many.
 */
async function fromBasket() {
  const id = String(route.query.basket || '');
  if (!id) return;
  if (!shopper.value) { router.replace({ path: `/s/${slug.value}/login`, query: { next: route.fullPath } }); return; }
  try {
    const r = await api.get(`/api/v1/shop/${slug.value}/baskets/${id}`);
    if (!r.items.length) return;
    clearCart();
    for (const l of r.items) add({ variant_id: l.variant_id, name: l.name, price: l.price }, Number(l.qty));
    toast.success(t('جبنا لك سلتك الأسبوعية — راجعها وأكّد'));
  } catch (e) { toast.error(errText(e)); }
  router.replace({ path: route.path });
}
loadMine().then(fromBasket).then(reprice);
</script>
<style>
.sh-h1{font-size:22px;font-family:var(--display)}
</style>
