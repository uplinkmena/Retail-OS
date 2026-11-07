<template>
  <main class="lp-page">
    <div class="lp-bar no-print">
      <strong>{{ o ? o.code : '' }}</strong>
      <span class="grow"></span>
      <label class="row sm" style="gap:6px"><input v-model="show.receipt" type="checkbox" /> {{ $t('الإيصال') }}</label>
      <label class="row sm" style="gap:6px"><input v-model="show.tags" type="checkbox" /> {{ $t('التيكتات ({0})', [pieces.length]) }}</label>
      <UiButton variant="ghost" icon="close" :to="o ? `/laundry/${o.id}` : '/laundry'">{{ $t('رجوع للتذكرة') }}</UiButton>
      <UiButton variant="primary" icon="printer" :disabled="!o" @click="print">{{ $t('اطبع') }}</UiButton>
    </div>
    <p v-if="error" class="lp-receipt">{{ error }}</p>

    <!-- the customer's receipt, 80 mm -->
    <article v-if="o && show.receipt" class="lp-receipt">
      <h1>{{ me?.tenant.name }}</h1>
      <div class="lp-code" v-html="code(o.code)"></div>
      <p class="lp-meta">{{ o.customer_label }}<template v-if="o.phone"> · <span dir="ltr">{{ o.phone }}</span></template><br>
        {{ $t('استلام') }}: {{ stamp(o.created_at) }}<br><strong>{{ $t('هتجهز') }}: {{ stamp(o.due_at) }}</strong><template v-if="o.express"> — {{ $t('مستعجل') }}</template></p>
      <table>
        <tr v-for="p in pieces" :key="p.id"><td class="q" dir="ltr">{{ p.tag.split('-').pop() }}</td><td>{{ p.item_name }} — {{ SERVICE()[p.service] }}<template v-if="p.unit !== 'piece'"> ({{ p.qty }})</template>
          <div v-if="p.color || p.defects?.length" class="lp-def">{{ [p.color, ...(p.defects || [])].filter(Boolean).join(' · ') }}</div></td><td class="m">{{ fmtDec(p.amount) }}</td></tr>
      </table>
      <div class="lp-row"><span>{{ $t('{0} قطعة', [pieces.length]) }}</span><span>{{ fmtDec(o.subtotal) }}</span></div>
      <div v-if="o.covered > 0" class="lp-row"><span>{{ $t('من الاشتراك') }}</span><span>− {{ fmtDec(o.covered) }}</span></div>
      <div v-if="o.express_fee > 0" class="lp-row"><span>{{ $t('مستعجل') }}</span><span>+ {{ fmtDec(o.express_fee) }}</span></div>
      <div v-if="o.discount > 0" class="lp-row"><span>{{ $t('خصم') }}</span><span>− {{ fmtDec(o.discount) }}</span></div>
      <div class="lp-row total"><span>{{ $t('الإجمالي') }}</span><span>{{ fmtMoney(o.total, cur) }}</span></div>
      <div class="lp-row"><span>{{ $t('اتدفع') }}</span><span>{{ fmtDec(o.paid) }}</span></div>
      <div class="lp-row"><strong>{{ $t('الباقي') }}</strong><strong>{{ fmtDec(o.left) }}</strong></div>
      <p class="lp-foot">{{ $t('هات الإيصال ده وإنت بتستلم. العيوب المكتوبة اتشافت وقت الاستلام.') }}</p>
    </article>

    <!-- one tag per piece, pinned to it -->
    <section v-if="o && show.tags" class="lp-tags">
      <div v-for="p in pieces" :key="p.id" class="lp-tag">
        <div class="lp-tag-top"><strong>{{ p.item_name }}</strong><span>{{ short(o.customer_label) }}</span></div>
        <div class="lp-tag-code" v-html="code(p.tag)"></div>
        <div class="lp-tag-bot"><span>{{ SERVICE()[p.service] }}</span><span>{{ dayShort(o.due_at) }}<template v-if="o.express"> ⚡</template></span></div>
      </div>
    </section>
  </main>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useRoute } from 'vue-router';
import { UiButton, fmtDec, fmtMoney } from '../../ui';
import { api, errText } from '../../api';
import { printIfCopy, printPage } from '../printing';
import { me } from '../session';
import { dateLocale } from '../../i18n';
import { toSvg } from '../../lib/barcode';
import { stampIn } from '../bookings';
import { SERVICE } from '../laundry';

/** The paper: the customer's receipt on the 80 mm printer, and a tag with a barcode pinned to every piece. */
const route = useRoute();
const o = ref<any>(null); const pieces = ref<any[]>([]); const error = ref('');
const show = reactive({ receipt: true, tags: true });
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
const stamp = (s: any) => stampIn(s, tz.value);
const dayShort = (s: any) => (s ? new Date(s).toLocaleDateString(dateLocale(), { timeZone: tz.value, weekday: 'short', day: 'numeric', month: 'numeric' }) : '');
const short = (n: string) => String(n || '').split(/\s+/).slice(0, 2).join(' ');
const code = (v: string) => toSvg(v, { module: 1.6, height: 38, text: true });
function print() { void printPage('receipt'); }
onMounted(async () => {
  try { const r = await api.get(`/api/v1/laundry/orders/${route.params.id}`); o.value = r.order; pieces.value = r.pieces; }
  catch (e) { error.value = errText(e); }
  printIfCopy('receipt', { failed: error.value || null });
});
</script>
<style>
.lp-page{min-height:100vh;background:var(--bg);padding-bottom:30px}
.lp-bar{position:sticky;top:0;z-index:2;display:flex;gap:12px;align-items:center;padding:10px 16px;background:var(--tile);border-bottom:1px solid var(--line);flex-wrap:wrap}
.lp-receipt{width:72mm;margin:20px auto;padding:10px;background:#fff;color:#000;font-size:12.5px;box-shadow:0 6px 24px rgba(0,0,0,.12);direction:rtl}
.lp-receipt h1{font-size:17px;text-align:center;margin:2px 0 6px}
.lp-code{text-align:center}
.lp-code svg,.lp-tag-code svg{max-width:100%;height:auto}
.lp-meta{text-align:center;margin:6px 0 8px;line-height:1.6}
.lp-receipt table{width:100%;border-collapse:collapse;margin-bottom:6px}
.lp-receipt td{padding:3px 0;vertical-align:top;border-bottom:1px dashed #999}
.lp-receipt td.q{width:22px;color:#555;padding-inline-end:6px}
.lp-receipt td.m{text-align:left;white-space:nowrap}
.lp-def{font-size:11px;color:#444}
.lp-row{display:flex;justify-content:space-between;padding:2px 0}
.lp-row.total{font-size:15px;font-weight:700;border-top:1px solid #000;margin-top:4px;padding-top:4px}
.lp-foot{text-align:center;font-size:11px;margin:8px 0 0;color:#333}
.lp-tags{display:flex;flex-wrap:wrap;gap:10px;justify-content:center;margin:20px auto;max-width:900px}
.lp-tag{width:50mm;height:30mm;padding:2mm;background:#fff;color:#000;border:1px dashed #bbb;display:flex;flex-direction:column;justify-content:space-between;font-size:10px;direction:rtl;overflow:hidden}
.lp-tag-top,.lp-tag-bot{display:flex;justify-content:space-between;gap:4px}
.lp-tag-top strong{font-size:11px}
.lp-tag-code{text-align:center;line-height:0}
@media print{
  .no-print{display:none!important}
  .lp-page{background:#fff;padding:0}
  .lp-receipt{box-shadow:none;margin:0 auto;width:72mm;page-break-after:always}
  .lp-tags{display:block;margin:0}
  .lp-tag{border:0;page-break-after:always;margin:0}
  @page{margin:3mm}
}
</style>
