<template>
  <UiDrawer :open="!!saleId" :title="sale ? sale.code : $t('تفاصيل الفاتورة')" :subtitle="sale ? kindLabel : ''" width="680px" @close="$emit('close')">
    <UiSkeleton v-if="loading" :lines="10" />
    <div v-else-if="sale" class="stack lg">
      <div class="row">
        <UiBadge :tone="DOC_TONE[sale.status]">{{ DOC_STATUS[sale.status] || sale.status }}</UiBadge>
        <UiBadge v-if="sale.kind === 'return'" tone="warning">{{ $t('مرتجع') }}</UiBadge>
        <span class="caption t-3">{{ fmtDate(sale.completed_at || sale.created_at, true) }}</span>
      </div>

      <UiAlert v-if="sale.status === 'voided'" tone="danger" :title="$t('الفاتورة دي اتلغت')">
        <div class="stack sm-gap">
          <span>{{ sale.void_reason || $t('من غير سبب مكتوب') }}</span>
          <span class="caption t-3">{{ $t('ألغاها {0} · {1}', [sale.voided_by_name || '—', fmtDate(sale.voided_at, true)]) }}</span>
        </div>
      </UiAlert>
      <UiAlert v-if="sale.kind === 'return'" tone="warning" :title="$t('ده مرتجع مش بيعة')">
        {{ sale.original_code ? $t('راجع على الفاتورة {0}', [sale.original_code]) : $t('مش مربوط بفاتورة أصلية.') }}
      </UiAlert>

      <dl class="kv">
        <dt>{{ $t('الكاشير') }}</dt><dd>{{ sale.sold_by_name || '—' }}</dd>
        <dt>{{ $t('نقطة البيع') }}</dt><dd>{{ whereLabel || '—' }}</dd>
        <dt>{{ $t('العميل') }}</dt><dd>{{ sale.customer_label || $t('بدون اسم') }}</dd>
        <template v-if="sale.authorized_by_name"><dt>{{ $t('باعتماد') }}</dt><dd>{{ sale.authorized_by_name }}</dd></template>
        <template v-if="sale.note"><dt>{{ $t('ملاحظة') }}</dt><dd>{{ sale.note }}</dd></template>
      </dl>

      <section v-if="Number(sale.returned_total) > 0 && d.returns.length" class="panel">
        <div class="panel-head">
          <h2>{{ $t('رجع منها') }}</h2>
          <span class="caption t-bad num pm">{{ neg(sale.returned_total) }}</span>
        </div>
        <div class="panel-body flush">
          <div v-for="r in d.returns" :key="r.id" class="p-row">
            <span class="grow"><strong class="sm mono ltr">{{ r.code }}</strong><br><span class="caption t-3">{{ fmtDate(r.completed_at, true) }}</span></span>
            <span class="num pm t-bad">{{ neg(r.total) }}</span>
          </div>
        </div>
      </section>

      <section class="panel">
        <div class="panel-head"><h2>{{ $t('الأصناف') }}</h2><span class="caption t-3">{{ $t('{0} سطر', [d.lines.length]) }}</span></div>
        <div class="panel-body flush">
          <div v-for="l in d.lines" :key="l.id" class="p-row">
            <span class="grow">
              <strong class="sm">{{ l.name }}</strong><br>
              <span class="caption t-3 pm">{{ $t('{0} × {1}', [qtyLabel(l), fmtMoney(l.unit_price, currency)]) }}</span>
              <span v-if="Number(l.discount_amount) > 0" class="caption t-3"> · {{ $t('خصم {0}', [fmtMoney(l.discount_amount, currency)]) }}</span>
              <span v-if="Number(l.returned_qty) > 0" class="caption t-bad"> · {{ $t('راجع منها {0}', [fmtNum(l.returned_qty, 3)]) }}</span>
              <span v-if="l.note" class="caption t-3"> · {{ l.note }}</span>
              <span v-if="l.serials && l.serials.length" class="row sd-serials"><span v-for="s in l.serials" :key="s" class="chip mono ltr">{{ s }}</span></span>
            </span>
            <span class="num">{{ fmtMoney(l.total, currency) }}</span>
          </div>
        </div>
      </section>

      <section class="panel">
        <div class="panel-body sd-tot">
          <div class="sd-t"><span class="t-2">{{ $t('المجموع') }}</span><span class="num">{{ fmtMoney(sale.subtotal, currency) }}</span></div>
          <div v-if="Number(sale.discount_total) > 0" class="sd-t">
            <span class="t-2">{{ $t('الخصم') }}<span v-if="sale.discount_reason" class="caption t-3"> · {{ sale.discount_reason }}</span></span>
            <span class="num pm">{{ neg(sale.discount_total) }}</span>
          </div>
          <div v-if="Number(sale.tax_total) > 0" class="sd-t"><span class="t-2">{{ $t('الضريبة') }}</span><span class="num">{{ fmtMoney(sale.tax_total, currency) }}</span></div>
          <div class="sd-t big"><span>{{ $t('الإجمالي') }}</span><span class="num pm" :class="{ 't-bad': sale.kind === 'return' }">{{ sale.kind === 'return' ? neg(sale.total) : fmtMoney(sale.total, currency) }}</span></div>
          <div class="sd-t"><span class="t-2">{{ $t('المدفوع') }}</span><span class="num">{{ fmtMoney(sale.paid_total, currency) }}</span></div>
          <div v-if="Number(sale.change_given) > 0" class="sd-t"><span class="t-2">{{ $t('الباقي') }}</span><span class="num">{{ fmtMoney(sale.change_given, currency) }}</span></div>
          <div v-if="Number(sale.credit_total) > 0" class="sd-t"><span class="t-2">{{ $t('وعلى الحساب') }}</span><span class="num t-bad">{{ fmtMoney(sale.credit_total, currency) }}</span></div>
          <template v-if="showCost">
            <div class="sd-t owner"><span class="t-3">{{ $t('التكلفة') }}</span><span class="num t-3">{{ fmtMoney(sale.cost_total, currency) }}</span></div>
            <div class="sd-t"><span class="t-3">{{ $t('مجمل الربح') }}</span><span class="num pm" :class="profit < 0 ? 't-bad' : 't-ok'">{{ fmtMoney(profit, currency) }}</span></div>
          </template>
        </div>
      </section>

      <section v-if="d.payments.length" class="panel">
        <div class="panel-head"><h2>{{ $t('الدفع') }}</h2></div>
        <div class="panel-body flush">
          <div v-for="(p, i) in d.payments" :key="i" class="p-row">
            <span class="grow">
              <strong class="sm">{{ PAY[p.method] || p.method }}</strong><span v-if="p.reference" class="caption t-3"> · <span class="mono ltr">{{ p.reference }}</span></span><br>
              <span class="caption t-3">{{ fmtDate(p.at, true) }}</span>
            </span>
            <span class="num">{{ fmtMoney(p.amount, currency) }}</span>
          </div>
        </div>
      </section>
    </div>

    <SendWhatsApp :open="waOpen" :events="waEvents" :sale-id="saleId" @close="waOpen = false" />

    <template v-if="sale && (can('pos.reprint') || canWa)" #footer>
      <UiButton v-if="can('pos.reprint')" icon="receipt" @click="printReceipt">{{ $t('طباعة الإيصال') }}</UiButton>
      <UiButton v-if="canWa" icon="whatsapp" @click="waOpen = true">{{ $t('ابعت على واتساب') }}</UiButton>
    </template>
  </UiDrawer>
</template>
<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { UiDrawer, UiButton, UiBadge, UiAlert, UiSkeleton, fmtMoney, fmtNum, fmtDate, toast } from '../../ui';
import { api, errText } from '../../api';
import SendWhatsApp from './SendWhatsApp.vue';
import { can, hasModule, me } from '../session';
import { DOC_STATUS, DOC_TONE, PAY_METHODS as PAY } from '../labels';
import { t } from '../../i18n';

const props = defineProps<{ saleId: string | null }>();
defineEmits(['close']);
const d = ref<any>(null); const loading = ref(false);
const currency = computed(() => me.value?.tenant.currency || 'EGP');
const sale = computed(() => d.value?.sale || null);
const kindLabel = computed(() => (sale.value?.kind === 'return' ? t('مرتجع') : t('فاتورة بيع')));
const whereLabel = computed(() => [sale.value?.register_name, sale.value?.branch_name].filter(Boolean).join(' · '));
/** The server drops cost_total when the user may not see it, so its presence is the whole permission check. */
const showCost = computed(() => !!sale.value && sale.value.cost_total !== undefined && sale.value.cost_total !== null);
const profit = computed(() => (showCost.value ? Number(sale.value.total) - Number(sale.value.tax_total) - Number(sale.value.cost_total) : 0));
const neg = (v: any) => '−' + fmtMoney(v, currency.value);
const qtyLabel = (l: any) => fmtNum(l.qty, 3) + (l.unit_label ? ' ' + l.unit_label : '');

async function load() {
  if (!props.saleId) { d.value = null; return; }
  loading.value = true;
  try { d.value = await api.get(`/api/v1/sales/${props.saleId}`); }
  catch (e) { d.value = null; toast.error(errText(e)); } finally { loading.value = false; }
}
/** A receipt can be sent again, and a repair or a roast can be reported ready, as long as it has a customer. */
const waOpen = ref(false);
const canWa = computed(() => hasModule('whatsapp') && can('campaign.send') && !!sale.value?.customer_id && sale.value?.status === 'completed');
const waEvents = computed(() => (sale.value?.kind === 'return' ? ['sale_receipt'] : ['sale_receipt', 'order_ready']));
function printReceipt() { window.open(`/receipt/${sale.value.id}`, '_blank'); }
watch(() => props.saleId, load, { immediate: true });
</script>
<style>
.sd-serials{gap:4px;margin-top:6px}
.sd-tot{display:flex;flex-direction:column;gap:8px}
.sd-t{display:flex;align-items:baseline;justify-content:space-between;gap:12px;font-size:var(--fs-sm);line-height:var(--lh-sm)}
.sd-t.big{font-size:18px;font-weight:600;padding-top:10px;margin-top:2px;border-top:1px solid var(--line)}
.sd-t.owner{padding-top:10px;margin-top:2px;border-top:1px solid var(--line)}
</style>
