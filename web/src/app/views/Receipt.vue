<template>
  <div class="rc-page">
    <div class="rc-bar no-print">
      <UiButton icon="receipt" variant="primary" @click="print">{{ $t('طباعة') }}</UiButton>
      <UiSelect v-model="size" :options="[{ value: 'thermal', label: $t('رول ٨٠ مم') }, { value: 'a4', label: 'A4' }]" style="max-width:160px" />
      <div class="grow"></div>
      <UiButton variant="ghost" @click="close">{{ $t('إغلاق') }}</UiButton>
    </div>

    <UiSkeleton v-if="!d" :lines="10" />
    <article v-else class="rc" :class="size">
      <header class="rc-head">
        <img v-if="d.store.logo_url" :src="d.store.logo_url" alt="" class="rc-logo" />
        <strong class="rc-store">{{ d.store.name }}</strong>
        <span v-if="d.branch" class="rc-line">{{ d.branch.name }}<template v-if="d.branch.address"> · {{ d.branch.address }}</template></span>
        <span v-if="d.branch?.phone || d.store.phone" class="rc-line mono ltr">{{ d.branch?.phone || d.store.phone }}</span>
        <span v-if="isReturn" class="rc-kind">{{ $t('إيصال مرتجع') }}</span>
      </header>

      <div class="rc-meta">
        <span><span class="rc-k">{{ $t('رقم') }}</span><span class="mono ltr">{{ d.sale.code }}</span></span>
        <span><span class="rc-k">{{ $t('التاريخ') }}</span>{{ fmtDate(d.sale.completed_at || d.sale.created_at, true) }}</span>
        <span><span class="rc-k">{{ $t('الكاشير') }}</span>{{ d.sale.sold_by_name || '—' }}</span>
        <span v-if="d.sale.customer_label"><span class="rc-k">{{ $t('العميل') }}</span>{{ d.sale.customer_label }}</span>
        <span v-if="d.original"><span class="rc-k">{{ $t('على فاتورة') }}</span><span class="mono ltr">{{ d.original.code }}</span></span>
      </div>

      <table class="rc-items">
        <thead><tr><th>{{ $t('الصنف') }}</th><th>{{ $t('كمية') }}</th><th>{{ $t('سعر') }}</th><th>{{ $t('الإجمالي') }}</th></tr></thead>
        <tbody>
          <tr v-for="l in d.lines" :key="l.id">
            <td>
              {{ l.name }}
              <div v-if="l.serials?.length" class="rc-sub mono ltr">{{ l.serials.join('، ') }}</div>
              <div v-else-if="Number(l.discount_amount) > 0" class="rc-sub">{{ $t('خصم {0}', [fmtDec(l.discount_amount)]) }}</div>
            </td>
            <td class="num">{{ fmtNum(l.qty, 3) }}</td>
            <td class="num">{{ fmtDec(l.unit_price) }}</td>
            <td class="num">{{ fmtDec(l.total) }}</td>
          </tr>
        </tbody>
      </table>

      <div class="rc-totals">
        <div><span>{{ $t('المجموع') }}</span><span class="num">{{ fmtDec(Number(d.sale.subtotal) + Number(d.sale.discount_total)) }}</span></div>
        <div v-if="Number(d.sale.discount_total) > 0"><span>{{ $t('الخصم') }}</span><span class="num">−{{ fmtDec(d.sale.discount_total) }}</span></div>
        <div v-for="(p, i) in d.promotions || []" :key="i" class="rc-sub"><span>{{ p.name }}</span><span class="num">−{{ fmtDec(p.amount) }}</span></div>
        <div v-if="Number(d.sale.tax_total) > 0"><span>{{ $t('الضريبة') }} <span v-if="d.store.tax.inclusive" class="rc-sub">({{ $t('شاملة') }})</span></span><span class="num">{{ fmtDec(d.sale.tax_total) }}</span></div>
        <div class="rc-grand"><span>{{ isReturn ? $t('المرتجع') : $t('الإجمالي') }}</span><span class="num">{{ fmtDec(d.sale.total) }} {{ currencyLabel(d.store.currency) }}</span></div>
        <div v-for="(p, i) in d.payments" :key="i"><span>{{ methodLabel(p.method) }}<span v-if="p.reference" class="rc-sub mono ltr"> {{ p.reference }}</span></span><span class="num">{{ fmtDec(p.amount) }}</span></div>
        <div v-if="Number(d.sale.change_given) > 0"><span>{{ $t('الباقي') }}</span><span class="num">{{ fmtDec(d.sale.change_given) }}</span></div>
        <div v-if="Number(d.sale.credit_total) > 0" class="rc-credit"><span>{{ $t('على الحساب') }}</span><span class="num">{{ fmtDec(d.sale.credit_total) }}</span></div>
      </div>

      <footer class="rc-foot">
        <div class="rc-code" v-html="barcode"></div>
        <p v-if="d.footer">{{ d.footer }}</p>
        <p>{{ $t('شكرًا لزيارتك') }}</p>
      </footer>
    </article>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { UiButton, UiSelect, UiSkeleton, fmtNum, fmtDec, fmtDate, currencyLabel, toast } from '../../ui';
import { api, errText } from '../../api';
import { toSvg } from '../../lib/barcode';
import { t } from '../../i18n';

const route = useRoute();
const d = ref<any>(null);
const size = ref<'thermal' | 'a4'>((localStorage.getItem('ros.receipt.size') as any) || 'thermal');
const isReturn = computed(() => d.value?.sale.kind === 'return');
const barcode = computed(() => (d.value ? toSvg(d.value.sale.code.replace(/[^0-9A-Za-z]/g, ''), { module: 1.4, height: 38, text: false }) : ''));
const METHODS: Record<string, string> = { cash: t('كاش'), card: t('كارت'), wallet: t('محفظة'), transfer: t('تحويل'), credit: t('آجل') };
const methodLabel = (m: string) => METHODS[m] || m;
function print() { localStorage.setItem('ros.receipt.size', size.value); window.print(); }
function close() { window.close(); }
onMounted(async () => {
  try { d.value = await api.get(`/api/v1/pos/sales/${route.params.id}/receipt`); }
  catch (e) { toast.error(errText(e)); return; }
  if (route.query.print) setTimeout(print, 350);
});
</script>
<style>
.rc-page{min-height:100vh;background:var(--tile-2);padding:0 0 40px}
.rc-bar{position:sticky;top:0;display:flex;align-items:center;gap:10px;padding:12px 16px;background:var(--tile);border-bottom:1px solid var(--line);z-index:5}
.rc{margin:20px auto;padding:16px 18px;background:#fff;color:#111;font-family:var(--font);line-height:1.5}
.rc.thermal{width:80mm;font-size:12px}
.rc.a4{width:190mm;font-size:13px}
.rc-head{display:flex;flex-direction:column;align-items:center;gap:2px;text-align:center;padding-bottom:10px;border-bottom:1px dashed #999}
.rc-logo{max-height:48px;max-width:60%;object-fit:contain;margin-bottom:4px}
.rc-store{font-size:16px;font-weight:700}
.rc-line{font-size:11px;color:#444}
.rc-kind{margin-top:4px;padding:2px 10px;border:1px solid #111;border-radius:4px;font-weight:700}
.rc-meta{display:flex;flex-direction:column;gap:2px;padding:8px 0;font-size:11px;border-bottom:1px dashed #999}
.rc-meta span{display:flex;justify-content:space-between;gap:10px}
.rc-k{color:#555}
.rc-items{width:100%;border-collapse:collapse;margin:8px 0}
.rc-items th{font-size:10px;color:#555;text-align:start;font-weight:600;padding:4px 2px;border-bottom:1px solid #ccc}
.rc-items th:not(:first-child),.rc-items td:not(:first-child){text-align:end;white-space:nowrap}
.rc-items td{padding:5px 2px;vertical-align:top;border-bottom:1px dotted #ddd}
.rc-sub{font-size:10px;color:#666}
.rc-totals{display:flex;flex-direction:column;gap:3px;padding-top:8px;border-top:1px dashed #999}
.rc-totals > div{display:flex;justify-content:space-between;gap:10px}
.rc-grand{font-size:16px;font-weight:700;padding:6px 0;border-top:1px solid #111;border-bottom:1px solid #111;margin:4px 0}
.rc-credit{font-weight:700}
.rc-foot{display:flex;flex-direction:column;align-items:center;gap:6px;padding-top:12px;text-align:center;font-size:11px;color:#333}
.rc-code svg{max-width:100%}
@media print{
  .no-print{display:none!important}
  .rc-page{background:#fff;padding:0}
  .rc{margin:0;width:auto;box-shadow:none;padding:0 4mm}
  @page{margin:4mm}
}
</style>
