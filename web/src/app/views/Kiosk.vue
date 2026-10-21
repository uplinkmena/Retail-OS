<template>
  <div class="ks">
    <div v-if="!token" class="ks-setup">
      <BrandMark :size="64" />
      <h1>{{ $t('تجهيز الكشك') }}</h1>
      <p class="t-2">{{ $t('الصق كود الجهاز اللي طلع لك من شاشة «الأكشاك» في النظام. بيتحفظ على الجهاز ده بس.') }}</p>
      <UiInput v-model="typed" mono dir="ltr" placeholder="rosk_kiosk_…" @enter="adopt" />
      <UiButton variant="primary" block :disabled="typed.trim().length < 20" @click="adopt">{{ $t('ابدأ') }}</UiButton>
      <UiAlert v-if="error" tone="danger">{{ error }}</UiAlert>
    </div>

    <template v-else-if="me">
      <header class="ks-head">
        <img v-if="me.store.branding.logo_url" :src="me.store.branding.logo_url" alt="" class="ks-logo" />
        <div class="grow"><strong class="ks-store">{{ me.store.name }}</strong><span class="caption t-3">{{ me.branch?.name }}</span></div>
        <span v-if="me.device.mode === 'order' && basket.length" class="ks-count">{{ $t('{0} صنف', [basket.length]) }}</span>
      </header>

      <main class="ks-main">
        <div v-if="done" class="ks-done">
          <UiIcon name="check" :size="56" />
          <h2>{{ $t('طلبك وصل للفرع') }}</h2>
          <p class="ks-big mono ltr">{{ done.code }}</p>
          <p class="t-2">{{ $t('الإجمالي {0}. هنبعتلك كود الاستلام على واتساب أول ما يجهز، وتدفع على الكاشير.', [money(done.total)]) }}</p>
          <UiButton variant="primary" @click="reset">{{ $t('تمام') }}</UiButton>
        </div>

        <template v-else>
          <div class="ks-search">
            <UiInput ref="field" v-model="q" :placeholder="$t('امسح الباركود أو اكتب اسم الصنف')" @enter="lookup" />
            <UiButton variant="primary" :loading="busy" @click="lookup">{{ $t('دوّر') }}</UiButton>
          </div>

          <p v-if="!items.length && searched && !busy" class="ks-empty">{{ $t('مالقيناش حاجة بالاسم أو الكود ده. اسأل حد من الفرع.') }}</p>
          <div v-else-if="!items.length" class="ks-hint">
            <UiIcon name="barcode" :size="48" />
            <p>{{ me.device.mode === 'order' ? $t('اعرف السعر واطلب بنفسك — وخد طلبك جاهز من الكاشير.') : $t('قرّب الباركود من الماسح وهتعرف السعر.') }}</p>
          </div>

          <div class="ks-grid">
            <article v-for="it in items" :key="it.variant_id + (it.pack ? 'p' : '')" class="ks-item">
              <img v-if="it.image_url" :src="it.image_url" alt="" />
              <div class="ks-item-body">
                <strong>{{ it.name }}</strong>
                <span v-if="it.pack" class="caption t-3">{{ it.pack.name }} × {{ it.pack.factor }}</span>
                <span class="ks-price num">{{ money(it.pack?.price ?? it.price) }}</span>
                <span class="caption" :class="it.on_shelf ? 't-ok' : 't-bad'">{{ it.on_shelf ? $t('موجود في الفرع') : $t('خلصان دلوقتي') }}</span>
                <UiButton v-if="me.device.mode === 'order' && it.on_shelf && !it.pack && it.kind === 'product'" size="sm" variant="primary" @click="add(it)">{{ $t('ضيف للطلب') }}</UiButton>
              </div>
            </article>
          </div>

          <section v-if="me.device.mode === 'order' && basket.length" class="ks-basket">
            <h2>{{ $t('طلبك') }}</h2>
            <div v-for="b in basket" :key="b.variant_id" class="row between ks-line">
              <span class="grow">{{ b.name }}</span>
              <span class="row" style="gap:6px;align-items:center">
                <UiButton size="sm" variant="ghost" @click="bump(b, -1)">−</UiButton>
                <strong class="num">{{ b.qty }}</strong>
                <UiButton size="sm" variant="ghost" @click="bump(b, 1)">+</UiButton>
              </span>
              <span class="num" style="min-width:90px;text-align:end">{{ money(b.qty * b.price) }}</span>
            </div>
            <div class="row between"><strong>{{ $t('الإجمالي') }}</strong><strong class="num">{{ money(total) }}</strong></div>
            <div class="form-grid">
              <UiField :label="$t('اسمك')" v-slot="x"><UiInput :id="x.id" v-model="name" /></UiField>
              <UiField :label="$t('رقم الموبايل')" v-slot="x"><UiInput :id="x.id" v-model="phone" inputmode="tel" dir="ltr" /></UiField>
            </div>
            <UiAlert v-if="error" tone="danger">{{ error }}</UiAlert>
            <UiButton variant="primary" block :loading="busy" :disabled="name.trim().length < 2 || phone.trim().length < 8" @click="order">{{ $t('ابعت الطلب للفرع') }}</UiButton>
          </section>
        </template>
      </main>
    </template>

    <div v-else class="ks-setup">
      <UiAlert v-if="error" tone="danger" :title="$t('الكشك مش شغّال')">{{ error }}</UiAlert>
      <UiSkeleton v-else :lines="4" />
      <UiButton v-if="error" variant="ghost" @click="forget">{{ $t('استخدم كود تاني') }}</UiButton>
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import { UiAlert, UiButton, UiField, UiIcon, UiInput, UiSkeleton, fmtMoney } from '../../ui';
import { t } from '../../i18n';
import { applyTheme } from '../../theme';
import BrandMark from '../../shell/BrandMark.vue';

/**
 * The screen in the aisle. It speaks to its own door (/api/kiosk/v1) with the device token and nothing
 * else — no staff cookie is ever read or sent — and it forgets the customer a minute after they walk away.
 */
const KEY = 'ros.kiosk.token';
const read = () => { try { return localStorage.getItem(KEY) || ''; } catch { return ''; } };
const token = ref(read()); const typed = ref('');
const me = ref<any>(null); const error = ref(''); const busy = ref(false);
const q = ref(''); const items = ref<any[]>([]); const searched = ref(false);
const basket = ref<any[]>([]); const name = ref(''); const phone = ref(''); const done = ref<any>(null);
const field = ref<any>(null);
const total = computed(() => basket.value.reduce((n, b) => n + b.qty * b.price, 0));
// the same money format every other screen uses, so the price in the aisle reads like the price on the receipt
const money = (n: number) => fmtMoney(Number(n) || 0, me.value?.store.currency || 'EGP');

async function call(path: string, init: RequestInit = {}) {
  const r = await fetch(`/api/kiosk/v1${path}`, { ...init, credentials: 'omit', headers: { 'content-type': 'application/json', 'x-kiosk-token': token.value, ...(init.headers || {}) } });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data?.message_ar || data?.message || `HTTP ${r.status}`);
  return data;
}
async function boot() {
  error.value = '';
  try {
    me.value = await call('/me');
    const b = me.value.store.branding;
    applyTheme({ ...(b.look ? { look: b.look } : {}), ...(b.brand ? { brand: b.brand } : {}), mode: 'light' }, false);
    await nextTick(); focus();
  } catch (e: any) { error.value = e.message; }
}
function adopt() { try { localStorage.setItem(KEY, typed.value.trim()); } catch { /* private mode: it lives in memory for this visit */ } token.value = typed.value.trim(); boot(); }
function forget() { try { localStorage.removeItem(KEY); } catch { /* nothing to forget */ } token.value = ''; me.value = null; error.value = ''; }
function focus() { field.value?.$el?.querySelector?.('input')?.focus(); }

async function lookup() {
  const v = q.value.trim(); if (!v) return;
  busy.value = true; error.value = ''; touch();
  try { items.value = (await call(`/lookup?${/^\d{6,}$/.test(v) ? 'code' : 'q'}=${encodeURIComponent(v)}`)).items; searched.value = true; q.value = ''; }
  catch (e: any) { error.value = e.message; } finally { busy.value = false; focus(); }
}
function add(it: any) {
  touch();
  const hit = basket.value.find((b) => b.variant_id === it.variant_id);
  if (hit) hit.qty++; else basket.value.push({ variant_id: it.variant_id, name: it.name, price: it.price, qty: 1 });
}
function bump(b: any, d: number) { touch(); b.qty += d; if (b.qty <= 0) basket.value = basket.value.filter((x) => x !== b); }
async function order() {
  busy.value = true; error.value = '';
  try { done.value = await call('/orders', { method: 'POST', body: JSON.stringify({ name: name.value.trim(), phone: phone.value.trim(), lines: basket.value.map((b) => ({ variant_id: b.variant_id, qty: b.qty })) }) }); }
  catch (e: any) { error.value = e.message; } finally { busy.value = false; }
}
function reset() { basket.value = []; items.value = []; name.value = ''; phone.value = ''; done.value = null; searched.value = false; error.value = ''; nextTick(focus); }

// a customer who walks away takes nothing with them: the screen clears itself after a minute of silence
let idle: any = null;
function touch() { clearTimeout(idle); idle = setTimeout(reset, 60_000); }

onMounted(() => {
  const url = new URL(location.href); const fromUrl = url.searchParams.get('token');
  if (fromUrl) { typed.value = fromUrl; url.searchParams.delete('token'); history.replaceState(null, '', url.pathname); adopt(); return; }
  if (token.value) boot();
});
onBeforeUnmount(() => clearTimeout(idle));
</script>
<style>
.ks{min-height:100vh;background:var(--ground);color:var(--ink);display:flex;flex-direction:column}
.ks-setup{max-width:520px;margin:10vh auto;padding:24px;display:flex;flex-direction:column;gap:14px}
.ks-head{display:flex;align-items:center;gap:12px;padding:14px 20px;border-bottom:1px solid var(--line);background:var(--tile)}
.ks-logo{width:44px;height:44px;border-radius:var(--r-2);object-fit:cover}
.ks-store{display:block;font-size:20px;font-family:var(--display)}
.ks-count{background:var(--brand);color:var(--brand-ink);padding:6px 12px;border-radius:var(--r-pill);font-weight:600}
.ks-main{flex:1;padding:20px;max-width:1100px;width:100%;margin:0 auto;display:flex;flex-direction:column;gap:18px}
.ks-search{display:flex;gap:10px;align-items:stretch}.ks-search .ui-control{font-size:20px;height:56px}.ks-search>:first-child{flex:1}.ks-search>.ui-btn{height:56px;min-width:96px;font-size:18px}
.ks-hint,.ks-empty{text-align:center;color:var(--ink-3);padding:48px 16px;font-size:18px}
.ks-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:14px}
.ks-item{background:var(--tile);border:1px solid var(--line);border-radius:var(--r-3);overflow:hidden;display:flex;flex-direction:column}
.ks-item img{width:100%;aspect-ratio:4/3;object-fit:cover;background:var(--tile-2)}
.ks-item-body{padding:12px;display:flex;flex-direction:column;gap:6px}
.ks-price{font-size:28px;font-weight:700;color:var(--brand-text)}
.ks-basket{background:var(--tile);border:1px solid var(--line);border-radius:var(--r-3);padding:16px;display:flex;flex-direction:column;gap:12px}
.ks-line{padding:6px 0;border-bottom:1px solid var(--line)}
.ks-done{text-align:center;padding:48px 16px;display:flex;flex-direction:column;align-items:center;gap:12px;color:var(--ok)}
.ks-done h2,.ks-done p{color:var(--ink)}
.ks-big{font-size:44px;font-weight:700;letter-spacing:.06em}
</style>
