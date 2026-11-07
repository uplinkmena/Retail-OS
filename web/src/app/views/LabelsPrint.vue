<template>
  <div class="lp" :class="'lp-' + (job?.opts.template || 'shelf')">
    <div class="lp-bar no-print">
      <strong>{{ $t('معاينة الطباعة: {0} ملصق', [labels.length]) }}</strong>
      <span class="grow"></span>
      <button type="button" class="ui-btn primary" @click="doPrint">{{ $t('طباعة') }}</button>
      <button type="button" class="ui-btn secondary" :disabled="marked" @click="markPrinted">{{ marked ? $t('اتسجّلت ✓') : $t('تم، سجّل إنها اتطبعت') }}</button>
    </div>
    <p v-if="!job" class="lp-empty no-print">{{ $t('مفيش قائمة طباعة. ارجع لصفحة الملصقات.') }}</p>
    <div class="lp-sheet">
      <div v-for="(l, i) in labels" :key="i" class="lp-label">
        <div v-if="job?.opts.store" class="lp-store">{{ store }}</div>
        <div class="lp-name">{{ l.name }}<span v-if="l.variant_name"> — {{ l.variant_name }}</span></div>
        <div v-if="job?.opts.price" class="lp-price"><span class="lp-amount">{{ fmtNum(l.price, 2) }}</span> <span class="lp-cur">{{ currencyLabel(currency) }}</span><span v-if="l.sold_by_weight" class="lp-unit"> / {{ l.unit }}</span></div>
        <div class="lp-code" v-html="svg(l)"></div>
      </div>
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { fmtNum, currencyLabel, toast } from '../../ui';
import { api, errText } from '../../api';
import { printPage } from '../printing';
import { me, loadMe } from '../session';
import { toSvg } from '../../lib/barcode';
import { t } from '../../i18n';

/** Print-only page: one label per printed page for sticker printers, or a 3 × 8 A4 grid. Opened from «الملصقات». */
const job = ref<any>(null); const marked = ref(false);
try { job.value = JSON.parse(localStorage.getItem('ros.labels.print') || 'null'); } catch {}
const labels = computed(() => (job.value?.items || []).flatMap((it: any) => Array.from({ length: Math.min(500, Math.max(1, Number(it.qty) || 1)) }, () => it)));
const store = computed(() => me.value?.tenant.name || '');
const currency = computed(() => me.value?.tenant.currency || 'EGP');
function svg(l: any) {
  const code = l.barcode || l.sku || l.product_sku;
  if (!code) return '';
  const tpl = job.value?.opts.template;
  try { return toSvg(code, { module: tpl === 'shelf' ? 1.4 : 1.6, height: tpl === 'shelf' ? 34 : 44 }); } catch { return `<span class="lp-codetext">${String(code).replace(/[<&>"]/g, '')}</span>`; }
}
function doPrint() { if (job.value?.opts.template === 'a4') void printPage('a4'); else window.print(); }
async function markPrinted() {
  try { await api.post('/api/v1/labels/printed', { variant_ids: Array.from(new Set((job.value?.items || []).map((x: any) => x.variant_id))) }); marked.value = true; toast.success(t('اتسجّل إن اللافتات اتطبعت بالأسعار الحالية')); }
  catch (e) { toast.error(errText(e)); }
}
const PAGE: Record<string, string> = { shelf: 'size: 60mm 40mm; margin: 0', sticker: 'size: 38mm 25mm; margin: 0', a4: 'size: A4; margin: 12mm 0' };
onMounted(async () => {
  if (!me.value) await loadMe();
  document.title = t('طباعة الملصقات');
  const st = document.createElement('style');
  st.textContent = `@media print { @page { ${PAGE[job.value?.opts.template] || PAGE.shelf} } }`;
  document.head.appendChild(st);
});
</script>
<style>
.lp{min-height:100vh;background:#fff;color:#000;font-family:var(--font)}
.lp-bar{position:sticky;top:0;display:flex;align-items:center;gap:10px;padding:12px 16px;background:var(--tile);color:var(--ink);border-bottom:1px solid var(--line);z-index:5}
.lp-empty{padding:40px;text-align:center}
.lp-sheet{display:flex;flex-wrap:wrap;gap:6mm;padding:8mm;justify-content:flex-start}
.lp-label{box-sizing:border-box;border:1px dashed #bbb;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;overflow:hidden;padding:2mm;background:#fff}
.lp-store{font-size:8pt;color:#333}
.lp-name{font-size:9pt;font-weight:700;line-height:1.25;max-height:2.6em;overflow:hidden}
.lp-price{direction:ltr;unicode-bidi:isolate;font-weight:800}
.lp-cur,.lp-unit{font-size:8pt;font-weight:600}
.lp-code svg{max-width:100%;height:auto;display:block;margin:1mm auto 0}
.lp-codetext{font-family:monospace;font-size:9pt}
/* shelf tag 60 × 40 mm: the price is the hero */
.lp-shelf .lp-label{width:60mm;height:40mm}
.lp-shelf .lp-amount{font-size:22pt}
.lp-shelf .lp-code svg{max-height:12mm}
/* sticker 38 × 25 mm */
.lp-sticker .lp-label{width:38mm;height:25mm;padding:1mm}
.lp-sticker .lp-name{font-size:7pt}
.lp-sticker .lp-amount{font-size:10pt}
.lp-sticker .lp-code svg{max-height:12mm}
/* A4: 3 × 8 grid of 70 × 37 mm */
.lp-a4 .lp-sheet{display:grid;grid-template-columns:repeat(3,70mm);gap:0;padding:0;justify-content:center}
.lp-a4 .lp-label{width:70mm;height:37mm}
.lp-a4 .lp-amount{font-size:14pt}
.lp-a4 .lp-code svg{max-height:14mm}
@media print{
  .no-print{display:none!important}
  .lp-label{border:0}
  .lp-shelf .lp-sheet,.lp-sticker .lp-sheet{display:block;padding:0}
  .lp-shelf .lp-label,.lp-sticker .lp-label{page-break-after:always;break-after:page;margin:0}
  .lp-a4 .lp-sheet{padding:0}
}
</style>
