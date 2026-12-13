<template>
  <div class="lp" :class="'lp-' + (job?.opts.template || 'shelf')">
    <div class="lp-bar no-print">
      <strong>{{ $t('معاينة الطباعة: {0} ملصق', [labels.length]) }}</strong>
      <span class="grow"></span>
      <button type="button" class="ui-btn primary" @click="doPrint">{{ $t('طباعة') }}</button>
      <button v-if="job?.opts.template !== 'serial' && !job?.opts.used" type="button" class="ui-btn secondary" :disabled="marked" @click="markPrinted">{{ marked ? $t('اتسجّلت ✓') : $t('تم، سجّل إنها اتطبعت') }}</button>
    </div>
    <p v-if="!job" class="lp-empty no-print">{{ $t('مفيش قائمة طباعة. ارجع لصفحة الملصقات.') }}</p>
    <div v-if="tooWide.length" class="lp-warn no-print" role="alert">
      <strong>{{ $t('باركود {0} ملصق أعرض من الملصق ده، ولو اتصغّر القارئ مش هيقراه.', [tooWide.length]) }}</strong>
      <span>{{ $t('محتاج ملصق عرضه {0} مم على الأقل، زي «ملصق سيريال 50×25 مم». البرنامج مش هيصغّر الباركود عن الحد الآمن.', [fmtNum(needMm, 1)]) }}</span>
    </div>
    <div class="lp-sheet">
      <div v-for="(l, i) in labels" :key="i" class="lp-label" :style="labelStyle">
        <div class="lp-in" :style="inStyle">
          <div v-if="job?.opts.store" class="lp-store">{{ store }}</div>
          <div v-if="l.name" class="lp-name" :class="{ one: l.line }">{{ l.name }}<span v-if="l.variant_name"> — {{ l.variant_name }}</span></div>
          <div v-if="l.line" class="lp-line">{{ l.line }}</div>
          <div v-if="job?.opts.price && l.price != null" class="lp-price"><span class="lp-amount">{{ fmtNum(l.price, 2) }}</span> <span class="lp-cur">{{ currencyLabel(currency) }}</span><span v-if="l.sold_by_weight" class="lp-unit"> / {{ l.unit }}</span></div>
          <div class="lp-code" v-html="svg(l)"></div>
          <div v-if="job?.opts.under" class="lp-under">{{ job.opts.under }}</div>
        </div>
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
import { fitBarcode, toSvgMm } from '../../lib/barcode';
import { t } from '../../i18n';

/** Print-only page: one label per printed page for sticker printers, or a 3 × 8 A4 grid. Opened from «الملصقات». */
const job = ref<any>(null); const marked = ref(false);
try { job.value = JSON.parse(localStorage.getItem('ros.labels.print') || 'null'); } catch {}
const labels = computed(() => (job.value?.items || []).flatMap((it: any) => Array.from({ length: Math.min(500, Math.max(1, Number(it.qty) || 1)) }, () => it)));
const store = computed(() => me.value?.tenant.name || '');
const currency = computed(() => me.value?.tenant.currency || 'EGP');
/**
 * Room for the barcode on each label (its width less the label's padding) and how tall its bars are, in mm. The bars are drawn in
 * whole printer dots at the size the printer really prints (see fitBarcode), never stretched to fill the space or squeezed into it.
 */
const ROOM: Record<string, { w: number; h: number }> = { shelf: { w: 56, h: 9 }, sticker: { w: 36, h: 9 }, serial: { w: 48, h: 10 }, a4: { w: 66, h: 11 } };
const clamp = (v: any, lo: number, hi: number, d: number) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
/** A label size the owner typed (width × height in mm): the bars get its width less 1 mm each side, and about 38% of its height. */
const custom = () => { const w = clamp(job.value?.opts.w, 25, 100, 50), h = clamp(job.value?.opts.h, 15, 80, 25); return { W: w, H: h, w: w - 2, h: Math.min(14, Math.max(6, Math.round(h * 0.38))) }; };
const room = () => (job.value?.opts.template === 'custom' ? custom() : ROOM[job.value?.opts.template] || ROOM.shelf);
const labelStyle = computed(() => (job.value?.opts.template === 'custom' ? { width: `${custom().W}mm`, height: `${custom().H}mm` } : undefined));
/** A printer that prints a little off-centre: the whole face moves by what the owner set (mm), the label itself stays where it is. */
const inStyle = computed(() => { const dx = clamp(job.value?.opts.dx, -5, 10, 0), dy = clamp(job.value?.opts.dy, -5, 10, 0); return dx || dy ? { transform: `translate(${dx}mm, ${dy}mm)` } : undefined; });
/** Dots per inch of the printer: thermal sticker printers are 203 (most) or 300; an A4 sheet goes to an office printer. */
const dpi = () => (job.value?.opts.template === 'a4' ? 600 : Number(job.value?.opts.dpi) === 300 ? 300 : 203);
const codeOf = (l: any) => l.barcode || l.sku || l.product_sku || '';
const fitOf = (l: any) => { try { return codeOf(l) ? fitBarcode(codeOf(l), room().w, dpi()) : null; } catch { return null; } };
const tooWide = computed(() => (job.value?.items || []).filter((l: any) => fitOf(l)?.ok === false));
const needMm = computed(() => Math.max(0, ...tooWide.value.map((l: any) => fitOf(l)!.needMm)));
function svg(l: any) {
  const code = codeOf(l);
  if (!code) return '';
  const fit = fitOf(l);
  if (!fit) return `<span class="lp-codetext">${String(code).replace(/[<&>"]/g, '')}</span>`;
  return toSvgMm(code, { moduleMm: fit.moduleMm, heightMm: room().h, text: job.value?.opts.code_text !== false });
}
function doPrint() { if (job.value?.opts.template === 'a4') void printPage('a4'); else window.print(); }
async function markPrinted() {
  try { await api.post('/api/v1/labels/printed', { variant_ids: Array.from(new Set((job.value?.items || []).map((x: any) => x.variant_id))) }); marked.value = true; toast.success(t('اتسجّل إن اللافتات اتطبعت بالأسعار الحالية')); }
  catch (e) { toast.error(errText(e)); }
}
const PAGE: Record<string, string> = { shelf: 'size: 60mm 40mm; margin: 0', sticker: 'size: 38mm 25mm; margin: 0', serial: 'size: 50mm 25mm; margin: 0', a4: 'size: A4; margin: 12mm 0' };
onMounted(async () => {
  if (!me.value) await loadMe();
  document.title = t('طباعة الملصقات');
  const st = document.createElement('style');
  const page = job.value?.opts.template === 'custom' ? `size: ${custom().W}mm ${custom().H}mm; margin: 0` : PAGE[job.value?.opts.template] || PAGE.shelf;
  st.textContent = `@media print { @page { ${page} } }`;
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
/* printed at its own size: a barcode squeezed by the page is a barcode the scanner cannot read */
.lp-code svg{display:block;margin:1mm auto 0;flex:none}
.lp-warn{display:flex;flex-direction:column;gap:4px;margin:12px 16px 0;padding:12px 14px;border:1px solid var(--danger,#b42318);border-radius:var(--r-2,8px);background:var(--danger-soft,#fdecea);color:var(--ink,#000)}
.lp-codetext{font-family:monospace;font-size:9pt}
.lp-in{display:flex;flex-direction:column;align-items:center;justify-content:center;width:100%;min-width:0}
.lp-name.one{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%}
.lp-line{font-family:monospace;font-size:7pt;line-height:1.2;direction:ltr;unicode-bidi:isolate}
.lp-under{font-size:6.5pt;line-height:1.2}
/* a size the owner typed */
.lp-custom .lp-label{padding:1mm}
.lp-custom .lp-name{font-size:7.5pt}
.lp-custom .lp-amount{font-size:10pt}
/* shelf tag 60 × 40 mm: the price is the hero */
.lp-shelf .lp-label{width:60mm;height:40mm}
.lp-shelf .lp-amount{font-size:22pt}

/* sticker 38 × 25 mm */
.lp-sticker .lp-label{width:38mm;height:25mm;padding:1mm}
.lp-sticker .lp-name{font-size:7pt}
.lp-sticker .lp-amount{font-size:10pt}
/* serial / IMEI 50 × 25 mm: the model and its number */
.lp-serial .lp-label{width:50mm;height:25mm;padding:1mm}
.lp-serial .lp-name{font-size:7.5pt}
.lp-serial .lp-amount{font-size:10pt}
/* A4: 3 × 8 grid of 70 × 37 mm */
.lp-a4 .lp-sheet{display:grid;grid-template-columns:repeat(3,70mm);gap:0;padding:0;justify-content:center}
.lp-a4 .lp-label{width:70mm;height:37mm}
.lp-a4 .lp-amount{font-size:14pt}

@media print{
  .no-print{display:none!important}
  .lp-label{border:0}
  .lp-shelf .lp-sheet,.lp-sticker .lp-sheet,.lp-serial .lp-sheet,.lp-custom .lp-sheet{display:block;padding:0}
  .lp-shelf .lp-label,.lp-sticker .lp-label,.lp-serial .lp-label,.lp-custom .lp-label{page-break-after:always;break-after:page;margin:0}
  .lp-a4 .lp-sheet{padding:0}
}
</style>
