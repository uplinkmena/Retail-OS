<template>
  <div class="pp" :class="size" :style="{ '--b': d?.store.brand || '#4F46E5' }" dir="rtl">
    <div class="pp-bar no-print">
      <UiButton variant="primary" icon="printer" :disabled="!d" @click="print">{{ $t('اطبع') }}</UiButton>
      <UiButton variant="ghost" @click="$router.back()">{{ $t('رجوع') }}</UiButton>
      <span class="caption t-3">{{ $t('{0} بوستر، مقاس {1}', [d?.items.length || 0, SIZE_LABEL[size]]) }}</span>
    </div>
    <div class="pp-sheet">
      <article v-for="i in d?.items || []" :key="i.id" class="pp-card">
        <header class="pp-head">
          <img v-if="d.store.logo_url" :src="d.store.logo_url" alt="" class="pp-logo" />
          <strong class="pp-store">{{ d.store.name }}</strong>
        </header>
        <div class="pp-goods" aria-hidden="true"><svg v-for="g in goods" :key="g" viewBox="0 0 32 32" v-html="art?.items[g]"></svg></div>
        <img v-if="i.image_url && size !== 'a6'" :src="i.image_url" alt="" class="pp-img" />
        <h1 class="pp-name">{{ i.name }}</h1>
        <div class="pp-price"><b class="num">{{ fmtNum(i.price, 2) }}</b><span>{{ cur }}<template v-if="i.per_unit"> / {{ i.unit }}</template></span></div>
        <footer class="pp-foot" />
      </article>
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { UiButton, fmtNum, toast } from '../../ui';
import { api, errText } from '../../api';
import { useArt } from '../../ui/decor/art';
import { t } from '../../i18n';

/** Price posters with the shop's logo, its colour and the goods pictures of its decor: one A4, two A5 or four A6 to a page. */
const route = useRoute();
const size = computed(() => (['a4', 'a5', 'a6'].includes(String(route.query.size)) ? String(route.query.size) : 'a4'));
const SIZE_LABEL: Record<string, string> = { a4: 'A4', a5: 'A5', a6: 'A6' };
const d = ref<any>(null);
const art = useArt(() => d.value?.store.decor || 'shop');
const goods = computed(() => (art.value ? art.value.floor.slice(0, 4) : []));
const cur = computed(() => (d.value?.store.currency === 'EGP' || !d.value ? t('ج.م') : d.value.store.currency));
const print = () => window.print();
onMounted(async () => {
  const ids = String(route.query.ids || '').split(',').filter((x) => /^[0-9a-f-]{36}$/.test(x));
  if (!ids.length) return;
  try { d.value = await api.post('/api/v1/signage/posters', { product_ids: ids }); } catch (e) { toast.error(errText(e)); }
});
</script>
<style>
.pp{background:#E5E7EB;min-height:100vh;padding:16px;color:#111}
.pp-bar{display:flex;gap:10px;align-items:center;margin-bottom:16px;flex-wrap:wrap}
.pp-sheet{display:flex;flex-wrap:wrap;gap:16px;justify-content:center}
.pp-card{position:relative;background:#fff;display:flex;flex-direction:column;align-items:center;text-align:center;overflow:hidden;box-shadow:0 2px 10px rgba(0,0,0,.12);border-top:14px solid var(--b)}
.pp.a4 .pp-card{width:210mm;height:297mm;padding:16mm 14mm;gap:8mm}
.pp.a5 .pp-card{width:148mm;height:210mm;padding:10mm;gap:5mm}
.pp.a6 .pp-card{width:105mm;height:148mm;padding:7mm;gap:3mm}
.pp-head{display:flex;align-items:center;gap:4mm;justify-content:center}
.pp-logo{height:18mm;max-width:40mm;object-fit:contain}
.pp.a6 .pp-logo{height:10mm}
.pp-store{font-size:7mm}
.pp.a6 .pp-store{font-size:5mm}
.pp-goods{position:absolute;inset-inline-end:6mm;top:6mm;display:flex;flex-direction:column;gap:3mm;opacity:.9}
.pp-goods svg{width:14mm;height:14mm}
.pp.a6 .pp-goods svg{width:8mm;height:8mm}
.pp-img{width:100%;flex:1;min-height:0;object-fit:contain}
.pp-name{margin:0;font-size:16mm;line-height:1.15;font-weight:800}
.pp.a5 .pp-name{font-size:11mm}
.pp.a6 .pp-name{font-size:8mm;margin-top:auto}
.pp-price{display:flex;align-items:baseline;gap:3mm;margin-top:auto;color:var(--b)}
.pp-price b{font-size:40mm;line-height:1;font-weight:900}
.pp.a5 .pp-price b{font-size:28mm}
.pp.a6 .pp-price b{font-size:20mm}
.pp-price span{font-size:9mm;color:#333}
.pp.a6 .pp-price span{font-size:5mm}
.pp-foot{position:absolute;inset:auto 0 0;height:6mm;background:repeating-linear-gradient(90deg,var(--b) 0 14px,transparent 14px 22px)}
@media print{
  .no-print{display:none!important}
  .pp{background:#fff;padding:0;min-height:0}
  .pp *{-webkit-print-color-adjust:exact;print-color-adjust:exact}
  .pp-card{box-shadow:none;break-inside:avoid;page-break-inside:avoid}
  .pp-sheet{gap:0}
  .pp.a4 .pp-card{page:a4p;break-after:page}
  .pp.a5 .pp-card{page:a5p;break-after:page}
  .pp.a6 .pp-sheet{page:a4p;display:grid;grid-template-columns:105mm 105mm;justify-content:center}
}
@page a4p{size:A4 portrait;margin:0}
@page a5p{size:A5 portrait;margin:0}
</style>
