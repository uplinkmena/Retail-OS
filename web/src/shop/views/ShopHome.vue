<template>
  <ShopNurseryHome v-if="shop?.nursery" />
  <ShopLaundry v-else-if="shop?.laundry" />
  <div v-else class="stack lg">
    <UiInput v-model="q" icon="search" :placeholder="$t('دوّر على اللي إنت عايزه')" @enter="load" />

    <!-- a shop that sells hours says so on its front page, not from behind a menu -->
    <div v-if="shop?.books || shop?.parts || shop?.workshop || shop?.vet || shop?.perfume || shop?.appointments || shop?.recurring || shop?.sports || shop?.events || shop?.rental" class="row wrap">
      <UiButton v-if="shop?.books" variant="primary" icon="book" :to="`/s/${slug}/lists`">{{ $t('قوايم المدارس') }}</UiButton>
      <UiButton v-if="shop?.books" variant="outline" icon="bookmark" :to="`/s/${slug}/lists?tab=books`">{{ $t('احجز كتاب خارجي') }}</UiButton>
      <UiButton v-if="shop?.workshop" variant="primary" :icon="shop?.tailor ? 'scissors' : shop?.press ? 'printer' : 'tool'" :to="`/s/${slug}/jobs`">{{ shop?.tailor ? $t('اطلب تفصيل') : shop?.press ? $t('اطلب عرض سعر') : $t('اطلب معاينة') }}</UiButton>
      <UiButton v-if="shop?.tailor" variant="outline" icon="ruler" :to="`/s/${slug}/jobs?tab=sizes`">{{ $t('مقاساتي') }}</UiButton>
      <UiButton v-if="shop?.parts" variant="primary" icon="car" :to="`/s/${slug}/parts`">{{ $t('قطع لعربيتك') }}</UiButton>
      <UiButton v-if="shop?.vet" variant="primary" icon="paw" :to="`/s/${slug}/pets`">{{ $t('حيواناتي') }}</UiButton>
      <UiButton v-if="shop?.perfume" variant="primary" icon="sparkle" :to="`/s/${slug}/perfumes`">{{ $t('ركّب برفانك') }}</UiButton>
      <UiButton v-if="shop?.events" variant="primary" icon="calendar" :to="`/s/${slug}/events`">{{ $t('احجز القاعة') }}</UiButton>
      <UiButton v-if="shop?.rental" variant="primary" icon="shirt" :to="`/s/${slug}/rental`">{{ $t('أجّر فستان أو بدلة') }}</UiButton>
      <UiButton v-if="shop?.sports" variant="primary" icon="ball" :to="`/s/${slug}/sports`">{{ $t('احجز ملعب أو حصة') }}</UiButton>
      <UiButton v-if="shop?.appointments" variant="primary" icon="calendar" :to="`/s/${slug}/book`">{{ $t('احجز ميعاد') }}</UiButton>
      <UiButton v-if="shop?.recurring" variant="outline" icon="refresh" :to="`/s/${slug}/basket`">{{ $t('السلة الأسبوعية') }}</UiButton>
    </div>

    <div v-if="categories.length" class="sh-cats">
      <button type="button" class="sh-cat" :class="{ on: !cat }" @click="pick(null)">{{ $t('الكل') }}</button>
      <button v-for="k in categories" :key="k.id" type="button" class="sh-cat" :class="{ on: cat === k.id }" @click="pick(k.id)">{{ k.name }}</button>
    </div>

    <UiSkeleton v-if="loading" :lines="8" />
    <UiEmpty v-else-if="!items.length" icon="box" :title="q ? $t('مفيش نتيجة') : $t('لسه مفيش أصناف')" :text="q ? $t('جرّب كلمة تانية.') : $t('لسه بنجهّز الأصناف.')" />
    <div v-else class="sh-grid">
      <article v-for="p in items" :key="p.variant_id" class="sh-item" :class="{ out: !p.in_stock }">
        <ProductThumb :src="p.image_url" :name="p.name" size="lg" />
        <div class="sh-item-body">
          <strong class="sm truncate-2">{{ p.name }}</strong>
          <span class="caption t-3">{{ p.unit_label }}<template v-if="p.available !== null && p.in_stock"> · {{ $t('متاح {0}', [fmtNum(p.available, 2)]) }}</template></span>
          <div class="row between">
            <strong class="num">{{ fmtMoney(p.price, currency) }}</strong>
            <UiButton v-if="!p.in_stock && shop?.back_in_stock" size="sm" variant="ghost" :loading="alerting === p.variant_id" @click="tellMe(p)">{{ waiting.has(p.variant_id) ? $t('هنقولك') : $t('قولي لما يرجع') }}</UiButton>
            <span v-else-if="!p.in_stock" class="caption t-bad">{{ $t('خلص') }}</span>
            <UiButton v-else-if="p.has_choices" size="sm" variant="primary" icon="plus" @click="choose(p)">{{ qtyOf(p) ? $t('ضيف تاني ({0})', [fmtNum(qtyOf(p), 2)]) : $t('اختار') }}</UiButton>
            <div v-else-if="qtyOf(p)" class="sh-qty">
              <button type="button" :aria-label="$t('إنقاص الكمية')" @click="setQty(p.variant_id, qtyOf(p) - 1)">−</button>
              <span class="num">{{ fmtNum(qtyOf(p), 2) }}</span>
              <button type="button" :aria-label="$t('زيادة الكمية')" @click="add(p, 1)">+</button>
            </div>
            <UiButton v-else size="sm" variant="primary" icon="plus" :aria-label="$t('ضيف للسلة')" @click="add(p, 1)" />
          </div>
        </div>
      </article>
    </div>

    <ModifierPicker :open="!!choice" :title="choice?.item.name || ''" :groups="choice?.groups || []" :base-price="Number(choice?.item.price || 0)" :currency="currency" with-qty with-note
                    @close="choice = null" @confirm="addChosen" />

    <div v-if="count" class="sh-bar">
      <router-link :to="`/s/${slug}/cart`" class="ui-btn primary block">{{ $t('السلة ({0}) · {1}', [count, fmtMoney(goods, currency)]) }}</router-link>
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed, ref } from 'vue';
import ProductThumb from '../../app/components/ProductThumb.vue';
import ModifierPicker from '../../app/components/ModifierPicker.vue';
import ShopNurseryHome from './ShopNurseryHome.vue';
import ShopLaundry from './ShopLaundry.vue';
import { UiButton, UiEmpty, UiInput, UiSkeleton, fmtMoney, fmtNum, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { add, cart, count, goods, setQty, shop, shopper, slug } from '../store';
import { useRouter } from 'vue-router';
import { t } from '../../i18n';

const items = ref<any[]>([]); const categories = ref<any[]>([]); const loading = ref(true);
const q = ref(''); const cat = ref<string | null>(null);
const currency = computed(() => shop.value?.currency || 'EGP');
const qtyOf = (p: any) => cart.lines.filter((l) => l.variant_id === p.variant_id).reduce((n, l) => n + Number(l.qty), 0);
// a dish that asks a question: the customer answers it before it reaches the basket; the server prices it
const choice = ref<any>(null);
async function choose(p: any) {
  try { const r = await api.get(`/api/v1/shop/${slug.value}/products/${p.id}/modifiers`); choice.value = { item: p, groups: r.groups }; }
  catch (e) { toast.error(errText(e)); }
}
function addChosen(v: { chosen: any[]; delta: number; qty: number; note: string | null }) {
  const p = choice.value.item;
  add({ ...p, name: v.chosen.length ? `${p.name} (${v.chosen.map((m) => m.name).join('، ')})` : p.name, price: Number(p.price) + v.delta, modifiers: v.chosen }, v.qty);
  choice.value = null;
}

async function load() {
  loading.value = true;
  try {
    const r = await api.get(`/api/v1/shop/${slug.value}/catalog` + qs({ q: q.value.trim(), category: cat.value, limit: 60 }));
    items.value = r.items; categories.value = r.categories;
  } catch (e) { toast.error(errText(e)); } finally { loading.value = false; }
}
function pick(id: string | null) { cat.value = id; load(); }

/**
 * Sold out is not a dead end: the shop can write the name down and say so when it is back. It needs an
 * account, because there is no way to message somebody the shop does not know.
 */
const router = useRouter();
const alerting = ref<string | null>(null);
const waiting = ref(new Set<string>());
async function tellMe(p: any) {
  if (!shopper.value) return router.push({ path: `/s/${slug.value}/login`, query: { next: `/s/${slug.value}` } });
  if (waiting.value.has(p.variant_id)) return;
  alerting.value = p.variant_id;
  try {
    const r = await api.post(`/api/v1/shop/${slug.value}/stock-alerts`, { variant_id: p.variant_id });
    waiting.value.add(p.variant_id);
    toast.success(r.message);
  } catch (e) { toast.error(errText(e)); } finally { alerting.value = null; }
}

load();
</script>
<style>
.sh-cats{display:flex;gap:8px;overflow-x:auto;padding-bottom:4px;scrollbar-width:none}
.sh-cats::-webkit-scrollbar{display:none}
.sh-cat{flex:none;height:38px;padding:0 16px;border-radius:var(--r-pill);border:1.5px solid var(--line);background:var(--tile);color:var(--ink-2);font-size:var(--fs-sm);font-weight:500}
.sh-cat.on{background:var(--brand);border-color:var(--brand);color:var(--brand-ink)}
.sh-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:12px}
.sh-item{display:flex;flex-direction:column;background:var(--tile);border:1px solid var(--line);border-radius:var(--r-3);overflow:hidden}
.sh-item.out{opacity:.55}
.sh-item .pthumb.lg{border-radius:0;width:100%}
.sh-item-body{display:flex;flex-direction:column;gap:6px;padding:10px 12px 12px}
</style>
