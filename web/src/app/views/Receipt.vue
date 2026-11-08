<template>
  <div class="rc-page">
    <div class="rc-bar no-print">
      <UiButton icon="printer" variant="primary" @click="print">{{ $t('طباعة') }}</UiButton>
      <UiSelect v-model="paper" :aria-label="$t('مقاس الورق')" :options="[{ value: '80', label: $t('رول ٨٠ مم') }, { value: '58', label: $t('رول ٥٨ مم') }, { value: 'a4', label: 'A4' }]" style="max-width:160px" />
      <UiButton v-if="direct()" variant="outline" icon="printer" :loading="busy" @click="printDirect">{{ $t('على الطابعة الحرارية') }}</UiButton>
      <div class="grow"></div>
      <UiButton variant="ghost" @click="close">{{ $t('إغلاق') }}</UiButton>
    </div>
    <UiSkeleton v-if="!d" :lines="10" />
    <div v-else class="rc-copies">
      <div v-for="n in copies" :key="n" class="rc-copy"><ReceiptPaper :d="d" :rs="d.receipt" :paper="paper" /></div>
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { UiButton, UiSelect, UiSkeleton, toast } from '../../ui';
import { api, errText } from '../../api';
import { devices, direct, paperPx, printCanvas } from '../devices';
import { KEPT_RECEIPT, drawReceipt, printIfCopy, printPage } from '../printing';
import ReceiptPaper from '../components/ReceiptPaper.vue';
import { t } from '../../i18n';

/** A sale's receipt, as the store designed it: printed from the browser, or sent to this computer's thermal printer. */
const route = useRoute();
const d = ref<any>(null); const busy = ref(false);
const paper = ref<'58' | '80' | 'a4'>('80');
/** the program's off-screen copy prints one: the copies are asked of the printer */
const silent = route.query.silent === '1';
const copies = computed(() => (silent ? 1 : Math.max(1, Math.min(3, Number(d.value?.receipt?.copies) || 1))));
/** a thermal printer fixed in Settings takes the receipt as dots; any other fixed printer gets this page with no dialog */
const measure = () => (document.querySelector('.rc-copies') as HTMLElement | null)?.scrollHeight || document.documentElement.scrollHeight;
function print() { if (devices.printer === 'windows' && devices.windows && devices.receipt_via !== 'driver') return printDirect(); void printPage('receipt', measure); }
async function printDirect() {
  busy.value = true;
  try { await printCanvas(await drawReceipt(d.value, d.value.receipt, paperPx(paper.value === '58' ? 58 : 80)), copies.value); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
function close() { window.close(); }
/**
 * Opened by the till to print (?print=1, a till with no printer fixed in Settings): it closes by itself once the print is done, and
 * Esc closes it, so the cashier is back on a new invoice with no click (Ibrahim: «يدخل لوحده على فاتورة جديدة»).
 */
const auto = !!route.query.print && !silent;
let dialog = false;
function onBefore() { dialog = true; }
function onAfter() { dialog = false; if (auto) setTimeout(close, 250); }
function onEsc(e: KeyboardEvent) { if (e.key === 'Escape') { e.preventDefault(); close(); } }
async function autoPrint() {
  await print();
  // printed with no dialog (a printer fixed in Settings): nothing left to wait for. With the dialog, «afterprint» closes it.
  if (!dialog) setTimeout(close, 600);
}
onUnmounted(() => { window.removeEventListener('beforeprint', onBefore); window.removeEventListener('afterprint', onAfter); window.removeEventListener('keydown', onEsc); });
onMounted(async () => {
  window.addEventListener('beforeprint', onBefore); window.addEventListener('afterprint', onAfter); window.addEventListener('keydown', onEsc);
  try {
    // a sale kept on the PC while the system was away: its receipt comes from what this PC kept, with no server (printing.ts printKept)
    if (route.params.id === 'kept') { d.value = JSON.parse(localStorage.getItem(KEPT_RECEIPT) || 'null'); if (!d.value) throw new Error(t('مفيش إيصال محفوظ')); }
    else d.value = await api.get(`/api/v1/pos/sales/${route.params.id}/receipt`);
    // the window's title says what it is, not the page's address
    document.title = `${t('إيصال')} ${d.value?.sale?.code || ''}`.trim();
  }
  catch (e) { toast.error(errText(e)); printIfCopy('receipt', { failed: errText(e) }); return; }
  paper.value = silent && devices.receipt_via === 'driver' ? ({ r80: '80', r58: '58', a4: 'a4' } as const)[devices.receipt_paper] : d.value.receipt?.paper === 'a4' ? 'a4' : (String(devices.width) as any);
  if (silent) printIfCopy('receipt', { measure });
  else if (route.query.print) setTimeout(() => void autoPrint(), 450);
});
</script>
<style>
.rc-page{min-height:100vh;background:var(--tile-2);padding:0 0 40px}
.rc-bar{position:sticky;top:0;display:flex;align-items:center;gap:10px;padding:12px 16px;background:var(--tile);border-bottom:1px solid var(--line);z-index:5}
@media print{
  .no-print{display:none!important}
  .rc-page{background:#fff;padding:0}
  .rc{margin:0;width:auto!important;box-shadow:none;padding:0 3mm}
  .rc-copy + .rc-copy{break-before:page}
  @page{margin:3mm}
}
</style>
