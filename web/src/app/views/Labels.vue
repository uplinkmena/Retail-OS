<template>
  <div class="stack lg">
    <PageHeader :title="$t('ملصقات الباركود ولافتات الأسعار')" :description="$t('اختار الأصناف والعدد وحجم الملصق واطبع. أي صنف سعره اتغيّر بيظهر هنا لحد ما تطبع لافتته الجديدة.')">
      <template #actions><UiButton variant="primary" icon="barcode" :disabled="!list.length" @click="print">{{ $t('طباعة {0} ملصق', [totalLabels]) }}</UiButton></template>
    </PageHeader>

    <div class="pe-grid">
      <div class="stack lg">
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('قائمة الطباعة') }}</h2><button v-if="list.length" type="button" class="link-btn caption" @click="list = []">{{ $t('مسح القائمة') }}</button></div>
          <div class="panel-body stack">
            <div class="hstack">
              <UiInput v-model="q" icon="search" class="grow" :placeholder="$t('ابحث عن صنف أو امسح الباركود')" @enter="search" />
              <UiButton @click="search" :loading="searching">{{ $t('بحث') }}</UiButton>
            </div>
            <div v-if="results.length" class="res">
              <button v-for="r in results" :key="r.id" type="button" class="res-item" @click="addProduct(r)"><ProductThumb :src="r.thumb" :name="r.name" size="sm" /><span class="grow">{{ r.name }}<span v-if="r.variant_count > 1" class="caption t-3"> · {{ $t('{0} نسخ', [r.variant_count]) }}</span></span><span class="num">{{ fmtNum(r.price, 2) }}</span><UiIcon name="plus" :size="16" /></button>
            </div>
            <UiEmpty v-if="!list.length" icon="barcode" :title="$t('القائمة فاضية')" :text="$t('ضيف أصناف بالبحث، أو من صفحة الأصناف (حدد واضغط «طباعة ملصقات»)، أو من الأصناف اللي سعرها اتغيّر.')" />
            <div v-else class="lab-list">
              <div v-for="(it, i) in list" :key="it.variant_id" class="lab-row">
                <span class="grow"><strong class="sm">{{ it.name }}</strong><span v-if="it.variant_name" class="caption t-3"> — {{ it.variant_name }}</span><br><span class="caption t-3 mono ltr">{{ it.barcode || it.sku || it.product_sku || $t('من غير باركود') }}</span></span>
                <span class="num sm">{{ fmtNum(it.price, 2) }}</span>
                <label class="qty"><span class="sr-only">{{ $t('العدد') }}</span><input class="ui-control mono" type="number" min="1" max="500" v-model.number="it.qty" /></label>
                <UiButton icon="trash" size="sm" variant="ghost" :aria-label="$t('حذف')" @click="list.splice(i, 1)" />
              </div>
            </div>
          </div>
        </section>
      </div>
      <aside class="stack lg">
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('شكل الملصق') }}</h2></div>
          <div class="panel-body stack">
            <div class="stack sm-gap" role="radiogroup" :aria-label="$t('شكل الملصق')">
              <button v-for="tpl in TEMPLATES" :key="tpl.key" type="button" role="radio" :aria-checked="opts.template === tpl.key" class="pick" :class="{ on: opts.template === tpl.key }" @click="opts.template = tpl.key"><strong class="sm">{{ tpl.name }}</strong><span class="caption t-3">{{ tpl.desc }}</span></button>
            </div>
            <UiSwitch v-model="opts.price" :label="$t('إظهار السعر')" />
            <UiSwitch v-model="opts.store" :label="$t('إظهار الاسم')" />
            <UiSwitch v-if="opts.template !== 'a4'" v-model="dpi300" :label="$t('طابعة الاستيكر 300 dpi')" :hint="$t('سيبها مقفولة لو طابعتك 203 dpi (أغلب الطابعات). المكتوب على علبة الطابعة أو ورقة الاختبار بتاعتها.')" />
          </div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('أسعار اتغيّرت') }}</h2><UiBadge :tone="pending.length ? 'warning' : 'success'">{{ pending.length }}</UiBadge></div>
          <div class="panel-body stack sm-gap">
            <p v-if="!pending.length" class="sm t-2">{{ $t('كل اللافتات متطبوعة بالأسعار الحالية.') }}</p>
            <template v-else>
              <div v-for="p in pending.slice(0, 8)" :key="p.variant_id" class="row between sm"><span class="truncate" style="max-width:70%">{{ p.name }}<span v-if="p.variant_name" class="t-3"> — {{ p.variant_name }}</span></span><span class="num">{{ fmtNum(p.price, 2) }}</span></div>
              <UiButton size="sm" icon="plus" @click="addPending">{{ $t('أضف الـ {0} للقائمة', [pending.length]) }}</UiButton>
            </template>
          </div>
        </section>
      </aside>
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import ProductThumb from '../components/ProductThumb.vue';
import { UiButton, UiInput, UiIcon, UiEmpty, UiBadge, UiSwitch, fmtNum, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { t } from '../../i18n';

const route = useRoute();
const TEMPLATES = [
  { key: 'shelf', name: t('لافتة رف 60×40 مم'), desc: t('سعر كبير واسم الصنف وباركود صغير') },
  { key: 'sticker', name: t('ستيكر باركود 38×25 مم'), desc: t('لطابعات الاستيكر الحرارية') },
  { key: 'serial', name: t('ملصق سيريال 50×25 مم'), desc: t('للموبايلات والأجهزة: باركود IMEI أو السيريال يتقري بسهولة') },
  { key: 'a4', name: t('ورقة A4 (24 ستيكر)'), desc: t('لأي طابعة عادية، 3 × 8') },
];
const list = ref<any[]>(loadList());
const opts = reactive({ template: localStorage.getItem('ros.labels.tpl') || 'shelf', price: true, store: false, dpi: localStorage.getItem('ros.labels.dpi') === '300' ? 300 : 203 });
watch(() => opts.template, (v) => { try { localStorage.setItem('ros.labels.tpl', v); } catch {} });
/** The sticker printer of this PC: 203 dots per inch (most) or 300. The bars are drawn in whole dots of it. */
const dpi300 = computed({ get: () => opts.dpi === 300, set: (v: boolean) => { opts.dpi = v ? 300 : 203; try { localStorage.setItem('ros.labels.dpi', String(opts.dpi)); } catch {} } });
watch(list, (v) => { try { localStorage.setItem('ros.labels.list', JSON.stringify(v)); } catch {} }, { deep: true });
const totalLabels = computed(() => list.value.reduce((n, x) => n + Math.max(1, Number(x.qty) || 1), 0));
function loadList() { try { return JSON.parse(localStorage.getItem('ros.labels.list') || '[]'); } catch { return []; } }

async function addVariants(ids: string[]) {
  const fresh = ids.filter((id) => !list.value.some((x) => x.variant_id === id));
  if (!fresh.length) return;
  try { const r = await api.post('/api/v1/labels/items', { variant_ids: fresh }); for (const it of r.items) list.value.push({ ...it, qty: 1 }); }
  catch (e) { toast.error(errText(e)); }
}
const q = ref(''); const results = ref<any[]>([]); const searching = ref(false);
async function search() {
  if (!q.value.trim()) return;
  searching.value = true;
  try {
    const code = q.value.trim();
    const hit = /^[0-9A-Za-z-]{6,}$/.test(code) ? await api.get(`/api/v1/catalog/scan?code=${encodeURIComponent(code)}`).catch(() => null) : null;
    if (hit) { await addVariants([hit.variant_id]); q.value = ''; results.value = []; return; }
    results.value = (await api.get(`/api/v1/products${qs({ q: code, limit: 12, kind: 'product' })}`)).items;
  } finally { searching.value = false; }
}
async function addProduct(r: any) {
  if (r.variant_count > 1) { const p = await api.get(`/api/v1/products/${r.id}`); await addVariants(p.variants.map((v: any) => v.id)); }
  else await addVariants([r.variant_id]);
}
const pending = ref<any[]>([]);
async function addPending() { await addVariants(pending.value.map((p) => p.variant_id)); }
function print() {
  try { localStorage.setItem('ros.labels.print', JSON.stringify({ at: Date.now(), opts: { ...opts }, items: list.value })); } catch {}
  window.open('/labels/print', '_blank');
}
onMounted(async () => {
  pending.value = await api.get('/api/v1/labels/pending').catch(() => []);
  const ids = String(route.query.v || '').split(',').filter((x) => /^[0-9a-f-]{36}$/.test(x));
  if (ids.length) await addVariants(ids);
});
</script>
<style>
.res{display:flex;flex-direction:column;border:1px solid var(--line);border-radius:var(--r-2);overflow:hidden}
.res-item{display:flex;align-items:center;gap:10px;padding:8px 12px;border-bottom:1px solid var(--line);text-align:start;font-size:var(--fs-sm)}
.res-item:last-child{border-bottom:0}
.res-item:hover{background:var(--tile-2)}
.lab-list{display:flex;flex-direction:column}
.lab-row{display:flex;align-items:center;gap:12px;padding:10px 0;border-bottom:1px solid var(--line)}
.lab-row:last-child{border-bottom:0}
.qty .ui-control{width:78px;height:36px;text-align:center}
</style>
