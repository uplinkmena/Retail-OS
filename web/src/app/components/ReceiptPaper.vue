<template>
  <article class="rc" :class="[paper === 'a4' ? 'a4' : `w${paper}`, rs.font]">
    <header class="rc-head">
      <img v-if="rs.show_logo && d.store.logo_url" :src="d.store.logo_url" alt="" class="rc-logo" />
      <strong class="rc-store">{{ d.store.name }}</strong>
      <span v-if="d.store.legal_name && d.store.legal_name !== d.store.name" class="rc-line">{{ d.store.legal_name }}</span>
      <span v-if="rs.show_address && (d.branch?.address || d.store.address)" class="rc-line">{{ d.branch?.name ? `${d.branch.name} · ` : '' }}{{ d.branch?.address || d.store.address }}</span>
      <span v-if="rs.show_phone && (d.branch?.phone || d.store.phone)" class="rc-line mono ltr">{{ d.branch?.phone || d.store.phone }}</span>
      <span v-if="rs.show_tax_no && d.store.tax_number" class="rc-line">{{ $t('رقم التسجيل الضريبي') }} <span class="mono">{{ d.store.tax_number }}</span></span>
      <span v-if="rs.show_cr && d.store.commercial_register" class="rc-line">{{ $t('سجل تجاري') }} <span class="mono">{{ d.store.commercial_register }}</span></span>
      <p v-if="rs.header" class="rc-note">{{ rs.header }}</p>
      <span v-if="isReturn" class="rc-kind">{{ $t('إيصال مرتجع') }}</span>
    </header>

    <div class="rc-meta">
      <span><span class="rc-k">{{ $t('رقم') }}</span><span class="mono ltr">{{ d.sale.code }}</span></span>
      <span><span class="rc-k">{{ $t('التاريخ') }}</span>{{ when }}</span>
      <span v-if="rs.show_cashier"><span class="rc-k">{{ $t('الكاشير') }}</span>{{ d.sale.sold_by_name || '—' }}</span>
      <span v-if="rs.show_customer && d.sale.customer_label"><span class="rc-k">{{ $t('العميل') }}</span>{{ d.sale.customer_label }}</span>
      <span v-if="d.sale.note"><span class="rc-k">{{ $t('ملاحظة') }}</span>{{ d.sale.note }}</span>
      <span v-if="d.original"><span class="rc-k">{{ $t('على فاتورة') }}</span><span class="mono ltr">{{ d.original.code }}</span></span>
    </div>

    <table class="rc-items">
      <thead><tr><th>{{ $t('الصنف') }}</th><th>{{ $t('كمية') }}</th><th>{{ $t('سعر') }}</th><th>{{ $t('الإجمالي') }}</th></tr></thead>
      <tbody>
        <tr v-for="(l, i) in d.lines" :key="l.id || i">
          <td>{{ l.name }}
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
      <div v-if="Number(d.sale.tax_total) > 0"><span>{{ $t('الضريبة') }} <span v-if="d.store.tax?.inclusive" class="rc-sub">({{ $t('شاملة') }})</span></span><span class="num">{{ fmtDec(d.sale.tax_total) }}</span></div>
      <div class="rc-grand"><span>{{ isReturn ? $t('المرتجع') : $t('الإجمالي') }}</span><span class="num">{{ fmtDec(d.sale.total) }} {{ currencyLabel(d.store.currency) }}</span></div>
      <div v-for="(p, i) in d.payments" :key="i"><span>{{ methodLabel(p.method) }}<span v-if="p.reference" class="rc-sub mono ltr"> {{ p.reference }}</span></span><span class="num">{{ fmtDec(p.amount) }}</span></div>
      <div v-if="Number(d.sale.change_given) > 0"><span>{{ $t('الباقي') }}</span><span class="num">{{ fmtDec(d.sale.change_given) }}</span></div>
      <div v-if="Number(d.sale.credit_total) > 0" class="rc-credit"><span>{{ $t('على الحساب') }}</span><span class="num">{{ fmtDec(d.sale.credit_total) }}</span></div>
    </div>

    <footer class="rc-foot">
      <div v-if="rs.show_barcode" class="rc-code" v-html="barcode"></div>
      <p v-if="d.footer || rs.footer">{{ rs.footer || d.footer }}</p>
      <p v-if="rs.policy" class="rc-policy">{{ rs.policy }}</p>
      <div v-if="d.qr" class="rc-qr">
        <svg :viewBox="`0 0 ${d.qr.rows.length + 4} ${d.qr.rows.length + 4}`" shape-rendering="crispEdges" aria-hidden="true"><rect width="100%" height="100%" fill="#fff" /><path :d="qrPath" fill="#000" /></svg>
        <span v-if="rs.qr_label">{{ rs.qr_label }}</span>
      </div>
      <p v-if="rs.thanks" class="rc-thanks">{{ rs.thanks }}</p>
    </footer>
  </article>
</template>
<script setup lang="ts">
import { computed } from 'vue';
import { fmtNum, fmtDec, fmtDate, currencyLabel } from '../../ui';
import { toSvg } from '../../lib/barcode';
import { t } from '../../i18n';
/** One receipt, the way the store designed it: the same paper on screen, in the print dialog and in the designer's preview. */
const p = defineProps<{ d: any; rs: any; paper: '58' | '80' | 'a4' }>();
const isReturn = computed(() => p.d.sale.kind === 'return');
const when = computed(() => fmtDate(p.d.sale.completed_at || p.d.sale.created_at, true));
const barcode = computed(() => toSvg(String(p.d.sale.code).replace(/[^0-9A-Za-z]/g, '') || '0', { module: 1.4, height: 38, text: false }));
const qrPath = computed(() => (p.d.qr?.rows || []).map((r: string, y: number) => [...r].map((c, x) => (c === '1' ? `M${x + 2} ${y + 2}h1v1h-1z` : '')).join('')).join(''));
const METHODS: Record<string, string> = { cash: t('كاش'), card: t('كارت'), wallet: t('محفظة'), transfer: t('تحويل'), credit: t('آجل') };
const methodLabel = (m: string) => METHODS[m] || m;
</script>
<style>
.rc{margin:20px auto;padding:16px 18px;background:#fff;color:#111;font-family:var(--font);line-height:1.5;box-shadow:0 1px 3px rgba(0,0,0,.08),0 8px 24px rgba(0,0,0,.06)}
.rc.w80{width:80mm;font-size:12px}
.rc.w58{width:58mm;font-size:11px;padding:12px 10px}
.rc.a4{width:190mm;font-size:13px}
.rc.large{font-size:14px}
.rc.w58.large{font-size:12.5px}
.rc-head{display:flex;flex-direction:column;align-items:center;gap:2px;text-align:center;padding-bottom:10px;border-bottom:1px dashed #999}
.rc-logo{max-height:56px;max-width:60%;object-fit:contain;margin-bottom:4px;filter:grayscale(1)}
.rc-store{font-size:1.35em;font-weight:700}
.rc-line{font-size:.9em;color:#444}
.rc-note{margin:4px 0 0;font-size:.92em;white-space:pre-line}
.rc-kind{margin-top:4px;padding:2px 10px;border:1px solid #111;border-radius:4px;font-weight:700}
.rc-meta{display:flex;flex-direction:column;gap:2px;padding:8px 0;font-size:.92em;border-bottom:1px dashed #999}
.rc-meta > span{display:flex;justify-content:space-between;gap:10px}
.rc-k{color:#555}
.rc-items{width:100%;border-collapse:collapse;margin:8px 0}
.rc-items th{font-size:.85em;color:#555;text-align:start;font-weight:600;padding:4px 2px;border-bottom:1px solid #ccc}
.rc-items th:not(:first-child),.rc-items td:not(:first-child){text-align:end;white-space:nowrap}
.rc-items td{padding:5px 2px;vertical-align:top;border-bottom:1px dotted #ddd}
.rc-sub{font-size:.85em;color:#666}
.rc-totals{display:flex;flex-direction:column;gap:3px;padding-top:8px;border-top:1px dashed #999}
.rc-totals > div{display:flex;justify-content:space-between;gap:10px}
.rc-grand{font-size:1.35em;font-weight:700;padding:6px 0;border-top:1px solid #111;border-bottom:1px solid #111;margin:4px 0}
.rc-credit{font-weight:700}
.rc-foot{display:flex;flex-direction:column;align-items:center;gap:6px;padding-top:12px;text-align:center;font-size:.92em;color:#333}
.rc-foot p{margin:0;white-space:pre-line}
.rc-policy{font-size:.85em;color:#555}
.rc-code svg{max-width:100%}
.rc-qr{display:flex;flex-direction:column;align-items:center;gap:4px}
.rc-qr svg{width:30mm;height:30mm}
.rc.w58 .rc-qr svg{width:24mm;height:24mm}
.rc-thanks{font-weight:700}
</style>
