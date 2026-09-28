<template>
  <div class="ml">
    <header class="ml-head">
      <button v-if="store || view !== 'browse'" type="button" class="ml-back" :aria-label="$t('رجوع')" @click="back"><span class="ml-arrow" aria-hidden="true">→</span></button>
      <div class="grow">
        <strong class="ml-name">{{ info?.mall.name || '…' }}</strong>
        <span class="caption t-3">{{ subtitle }}</span>
      </div>
      <button v-if="lines.length && view === 'browse'" type="button" class="ml-cart" @click="openBasket">
        <UiIcon name="basket" :size="18" /><span class="num">{{ lines.length }}</span>
      </button>
    </header>

    <main class="ml-main">
      <UiAlert v-if="fatal" tone="danger">{{ fatal }}</UiAlert>
      <UiSkeleton v-else-if="!info" :lines="6" />

      <!-- the mall's front: its shops -->
      <template v-else-if="view === 'browse' && !store">
        <UiAlert v-if="!info.mall.accepting" tone="warning">{{ $t('المول مش بيستقبل طلبات دلوقتي. تقدر تتفرج وتطلب بعدين.') }}</UiAlert>
        <p class="sm t-2">{{ feeText }}</p>
        <UiEmpty v-if="!info.stores.length" icon="store" :title="$t('لسه مفيش محلات')" />
        <div class="ml-stores">
          <button v-for="s in info.stores" :key="s.id" type="button" class="ml-store" @click="pickStore(s)">
            <img v-if="s.logo_url" :src="s.logo_url" alt="" />
            <span v-else class="ml-initial" :style="s.brand ? { background: s.brand, color: inkOn(s.brand) } : {}">{{ s.name.slice(0, 1) }}</span>
            <strong>{{ s.name }}</strong>
            <span v-if="inBasket(s.id)" class="caption t-brand">{{ $t('{0} في السلة', [inBasket(s.id)]) }}</span>
          </button>
        </div>
      </template>

      <!-- one shop's shelf -->
      <template v-else-if="view === 'browse' && store">
        <div class="ml-chips">
          <button v-for="s in info.stores" :key="s.id" type="button" class="ml-chip" :class="{ on: s.id === store.id }" @click="pickStore(s)">{{ s.name }}</button>
        </div>
        <UiInput v-model="q" icon="search" :placeholder="$t('دوّر في {0}', [store.name])" @enter="loadItems" />
        <UiSkeleton v-if="loading" :lines="6" />
        <UiEmpty v-else-if="!items.length" icon="box" :title="q ? $t('مفيش نتيجة') : $t('لسه مفيش أصناف')" />
        <div v-else class="ml-grid">
          <article v-for="p in items" :key="p.variant_id" class="ml-item" :class="{ out: !p.in_stock }">
            <ProductThumb :src="p.image_url" :name="p.name" size="lg" />
            <div class="ml-item-body">
              <strong class="sm truncate-2">{{ p.name }}</strong>
              <span class="caption t-3">{{ p.unit_label }}</span>
              <div class="row between">
                <strong class="num">{{ money(p.price) }}</strong>
                <span v-if="!p.in_stock" class="caption t-bad">{{ $t('خلص') }}</span>
                <div v-else-if="qtyOf(p)" class="ml-qty">
                  <button type="button" :aria-label="$t('إنقاص الكمية')" @click="bump(p, -1)">−</button>
                  <span class="num">{{ qtyOf(p) }}</span>
                  <button type="button" :aria-label="$t('زيادة الكمية')" @click="bump(p, 1)">+</button>
                </div>
                <UiButton v-else size="sm" variant="primary" icon="plus" :aria-label="$t('ضيف للسلة')" @click="bump(p, 1)" />
              </div>
            </div>
          </article>
        </div>
        <div v-if="lines.length" class="ml-bar">
          <UiButton variant="primary" block @click="openBasket">{{ $t('السلة ({0}) · {1}', [lines.length, money(rough)]) }}</UiButton>
        </div>
      </template>

      <!-- the basket, priced by each shop -->
      <template v-else-if="view === 'basket'">
        <UiSkeleton v-if="quoting" :lines="5" />
        <UiAlert v-else-if="quoteError" tone="danger">{{ quoteError }}</UiAlert>
        <template v-if="quote && !quoting">
          <section v-for="p in quote.parts" :key="p.tenant_id" class="ml-card">
            <h2 class="sm">{{ p.name }}</h2>
            <div v-for="l in p.lines" :key="l.variant_id" class="ml-line">
              <span class="grow sm">{{ l.name }}</span>
              <div class="ml-qty">
                <button type="button" :aria-label="$t('إنقاص الكمية')" @click="bumpLine(p.tenant_id, l.variant_id, -1)">−</button>
                <span class="num">{{ l.qty }}</span>
                <button type="button" :aria-label="$t('زيادة الكمية')" @click="bumpLine(p.tenant_id, l.variant_id, 1)">+</button>
              </div>
              <span class="num sm ml-amt">{{ money(l.total) }}</span>
            </div>
            <div class="row between caption t-3"><span>{{ $t('إجمالي المحل') }}</span><span class="num">{{ money(p.total) }}</span></div>
          </section>
          <section class="ml-card">
            <div class="row between sm"><span>{{ $t('الأصناف') }}</span><span class="num">{{ money(quote.subtotal) }}</span></div>
            <div class="row between sm"><span>{{ $t('التوصيل') }}</span><span class="num">{{ quote.delivery_fee ? money(quote.delivery_fee) : $t('مجاني') }}</span></div>
            <div class="row between"><strong>{{ $t('هتدفع للمندوب') }}</strong><strong class="num">{{ money(quote.total) }}</strong></div>
            <UiAlert v-if="quote.subtotal < quote.min_order" tone="warning">{{ $t('أقل طلب في المول {0}', [money(quote.min_order)]) }}</UiAlert>
          </section>
          <UiButton variant="primary" block :disabled="quote.subtotal < quote.min_order || !info.mall.accepting" @click="view = 'checkout'">{{ $t('كمّل الطلب') }}</UiButton>
        </template>
      </template>

      <!-- who and where -->
      <template v-else-if="view === 'checkout'">
        <section class="ml-card">
          <div class="form-grid">
            <UiField :label="$t('اسمك')" v-slot="x"><UiInput :id="x.id" v-model="form.name" autocomplete="name" /></UiField>
            <UiField :label="$t('رقم الموبايل')" v-slot="x"><UiInput :id="x.id" v-model="form.phone" inputmode="tel" dir="ltr" autocomplete="tel" /></UiField>
          </div>
          <div class="form-grid">
            <UiField :label="$t('المنطقة')" v-slot="x"><UiInput :id="x.id" v-model="form.area" /></UiField>
            <UiField :label="$t('الشارع')" v-slot="x"><UiInput :id="x.id" v-model="form.street" autocomplete="street-address" /></UiField>
          </div>
          <div class="form-grid">
            <UiField :label="$t('العمارة')" v-slot="x"><UiInput :id="x.id" v-model="form.building" /></UiField>
            <UiField :label="$t('الدور والشقة')" v-slot="x"><UiInput :id="x.id" v-model="form.floor" /></UiField>
          </div>
          <UiField :label="$t('علامة مميزة')" v-slot="x"><UiInput :id="x.id" v-model="form.landmark" :placeholder="$t('مثلاً: جنب الصيدلية')" /></UiField>
          <UiField :label="$t('ملاحظة للمندوب')" v-slot="x"><UiInput :id="x.id" v-model="form.note" /></UiField>
        </section>
        <UiAlert v-if="error" tone="danger">{{ error }}</UiAlert>
        <p class="caption t-3">{{ $t('الدفع كاش للمندوب عند الاستلام: {0}.', [money(quote?.total || 0)]) }}</p>
        <UiButton variant="primary" block :loading="busy" :disabled="!canSend" @click="send">{{ $t('ابعت الطلب') }}</UiButton>
      </template>

      <!-- done -->
      <div v-else-if="view === 'done' && done" class="ml-done">
        <UiIcon name="check" :size="52" />
        <h2>{{ $t('طلبك وصل') }}</h2>
        <p class="mono ltr ml-code">{{ done.code }}</p>
        <p class="t-2 sm">{{ $t('المحلات بتجهّز، ومندوب المول هيلمّ الطلب ويوصلك في حدود {0} دقيقة. هتدفع {1} عند الاستلام.', [done.eta_minutes, money(done.total)]) }}</p>
        <UiButton variant="primary" :to="`/mall-track/${done.track}`">{{ $t('تابع طلبك') }}</UiButton>
        <p class="caption t-3">{{ $t('احفظ لينك المتابعة — هو اللي بيوريك طلبك.') }}</p>
      </div>
    </main>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import ProductThumb from '../app/components/ProductThumb.vue';
import { UiAlert, UiButton, UiEmpty, UiField, UiIcon, UiInput, UiSkeleton, fmtMoney } from '../ui';
import { t } from '../i18n';
import { applyTheme } from '../theme';
import './mall.css';

/**
 * The mall's front door. It speaks only to /api/mall/v1 and carries no cookie of anybody's: the basket lives
 * on this phone, every price is the shop's own (asked of the server before the customer commits), and
 * the tracking link the server hands back is the only thing that finds the order again.
 */
type Line = { tenant_id: string; variant_id: string; name: string; price: number; qty: number };
const route = useRoute();
const slug = String(route.params.slug);
const KEY = `ros.mall.${slug}.basket`;
const FORM_KEY = `ros.mall.${slug}.me`;

const info = ref<any>(null); const fatal = ref('');
const store = ref<any>(null); const items = ref<any[]>([]); const loading = ref(false); const q = ref('');
const view = ref<'browse' | 'basket' | 'checkout' | 'done'>('browse');
const lines = ref<Line[]>(readJson(KEY, []));
const quote = ref<any>(null); const quoting = ref(false); const quoteError = ref('');
const form = reactive({ name: '', phone: '', area: '', street: '', building: '', floor: '', landmark: '', note: '', ...readJson(FORM_KEY, {}) });
const busy = ref(false); const error = ref(''); const done = ref<any>(null);

function readJson(k: string, fallback: any) { try { return JSON.parse(localStorage.getItem(k) || '') ?? fallback; } catch { return fallback; } }
function save(k: string, v: any) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode: the basket lives for this visit */ } }
watch(lines, (v) => save(KEY, v), { deep: true });

const money = (n: number) => fmtMoney(Number(n) || 0, info.value?.mall.currency || 'EGP');
const rough = computed(() => lines.value.reduce((n, l) => n + l.qty * l.price, 0));
const feeText = computed(() => {
  const m = info.value?.mall; if (!m) return '';
  if (!m.delivery_fee) return t('التوصيل مجاني.');
  return m.free_over ? t('التوصيل {0}، ومجاني لو طلبك فوق {1}.', [money(m.delivery_fee), money(m.free_over)]) : t('التوصيل {0} للطلب كله، مهما كان عدد المحلات.', [money(m.delivery_fee)]);
});
const subtitle = computed(() => (view.value === 'basket' ? t('السلة') : view.value === 'checkout' ? t('بيانات التوصيل') : view.value === 'done' ? t('طلبك وصل')
  : store.value ? store.value.name : t('كل المحلات في سلة واحدة وتوصيل واحد')));
/** A shop's own colour behind its initial, with whichever of black or white reads on it. */
function inkOn(hex: string) {
  const n = parseInt(hex.slice(1), 16); const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.6 ? '#111' : '#fff';
}
const inBasket = (tenantId: string) => lines.value.filter((l) => l.tenant_id === tenantId).length;
const qtyOf = (p: any) => lines.value.find((l) => l.variant_id === p.variant_id && l.tenant_id === store.value?.id)?.qty || 0;
const canSend = computed(() => form.name.trim().length >= 2 && form.phone.replace(/\D/g, '').length >= 8 && form.area.trim().length >= 2 && form.street.trim().length >= 2 && !!quote.value);

async function call(path: string, init: RequestInit = {}) {
  const r = await fetch(`/api/mall/v1${path}`, { ...init, credentials: 'omit', headers: { 'content-type': 'application/json', ...(init.headers || {}) } });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data?.message_ar || data?.message || `HTTP ${r.status}`);
  return data;
}
async function boot() {
  try {
    info.value = await call(`/m/${encodeURIComponent(slug)}`);
    const b = info.value.mall.branding || {};
    applyTheme({ ...(b.brand ? { brand: b.brand } : {}), mode: 'light' }, false);
    document.title = info.value.mall.name;
    // a shop that left the mall since the last visit leaves the basket too
    const open = new Set(info.value.stores.map((s: any) => s.id));
    lines.value = lines.value.filter((l) => open.has(l.tenant_id));
  } catch (e: any) { fatal.value = e.message; }
}
async function pickStore(s: any) { store.value = s; q.value = ''; await loadItems(); }
async function loadItems() {
  if (!store.value) return;
  loading.value = true;
  try { items.value = (await call(`/m/${encodeURIComponent(slug)}/stores/${store.value.id}/catalog?limit=200${q.value.trim() ? `&q=${encodeURIComponent(q.value.trim())}` : ''}`)).items; }
  catch (e: any) { fatal.value = e.message; } finally { loading.value = false; }
}
function bump(p: any, d: number) {
  const hit = lines.value.find((l) => l.variant_id === p.variant_id && l.tenant_id === store.value.id);
  if (hit) { hit.qty += d; if (hit.qty <= 0) lines.value = lines.value.filter((l) => l !== hit); }
  else if (d > 0) lines.value.push({ tenant_id: store.value.id, variant_id: p.variant_id, name: p.name, price: p.price, qty: 1 });
}
async function bumpLine(tenantId: string, variantId: string, d: number) {
  const hit = lines.value.find((l) => l.variant_id === variantId && l.tenant_id === tenantId);
  if (!hit) return;
  hit.qty += d; if (hit.qty <= 0) lines.value = lines.value.filter((l) => l !== hit);
  if (!lines.value.length) { view.value = 'browse'; return; }
  await priceIt();
}
async function priceIt() {
  quoting.value = true; quoteError.value = '';
  try { quote.value = await call(`/m/${encodeURIComponent(slug)}/quote`, { method: 'POST', body: JSON.stringify({ lines: lines.value.map((l) => ({ tenant_id: l.tenant_id, variant_id: l.variant_id, qty: l.qty })) }) }); }
  catch (e: any) { quoteError.value = e.message; quote.value = null; } finally { quoting.value = false; }
}
async function openBasket() { view.value = 'basket'; await priceIt(); }
function back() {
  if (view.value === 'checkout') view.value = 'basket';
  else if (view.value === 'basket') view.value = 'browse';
  else if (view.value === 'done') { view.value = 'browse'; store.value = null; }
  else store.value = null;
}
async function send() {
  busy.value = true; error.value = '';
  try {
    const f = { name: form.name.trim(), phone: form.phone.trim(), area: form.area.trim(), street: form.street.trim(), building: form.building.trim(), floor: form.floor.trim(), landmark: form.landmark.trim() };
    done.value = await call(`/m/${encodeURIComponent(slug)}/checkout`, { method: 'POST', body: JSON.stringify({
      name: f.name, phone: f.phone, note: form.note.trim() || null,
      address: { area: f.area, street: f.street, building: f.building || null, floor: f.floor || null, landmark: f.landmark || null },
      lines: lines.value.map((l) => ({ tenant_id: l.tenant_id, variant_id: l.variant_id, qty: l.qty })),
    }) });
    // next time the address is already there; the basket is not
    save(FORM_KEY, f);
    lines.value = []; view.value = 'done';
  } catch (e: any) { error.value = e.message; } finally { busy.value = false; }
}
onMounted(boot);
</script>
