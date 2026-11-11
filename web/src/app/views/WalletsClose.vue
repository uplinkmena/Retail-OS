<template>
  <div class="stack lg">
    <PageHeader :title="$t('تقفيل المحافظ')" :description="d ? dayText(d.day, true) : ''" :crumbs="[{ label: $t('المحافظ والشحن'), to: '/' }]">
      <template #actions><UiButton variant="outline" icon="printer" :disabled="!d" @click="print">{{ $t('اطبع') }}</UiButton></template>
    </PageHeader>
    <UiSkeleton v-if="!d" :lines="6" />
    <template v-else>
      <section class="panel wc-print">
        <div class="panel-head"><h2>{{ $t('يوم {0}', [dayText(d.day)]) }}</h2></div>
        <div class="panel-body">
          <dl class="vh-sum" style="box-shadow:none">
            <div><dt>{{ $t('عمليات') }}</dt><dd>{{ d.totals.count }}</dd></div>
            <div><dt>{{ $t('حجم') }}</dt><dd>{{ fmtMoney(d.totals.volume, cur) }}</dd></div>
            <div><dt>{{ $t('العمولة') }}</dt><dd class="t-ok">{{ fmtMoney(d.totals.profit, cur) }}</dd></div>
            <div><dt>{{ $t('دخل الدرج') }}</dt><dd>{{ fmtMoney(d.totals.cash_in, cur) }}</dd></div>
            <div><dt>{{ $t('طلع من الدرج') }}</dt><dd>{{ fmtMoney(d.totals.cash_out, cur) }}</dd></div>
          </dl>
          <div class="tr-scroll" style="margin-top:14px">
            <table class="tr-table">
              <thead><tr><th>{{ $t('العملية') }}</th><th class="n">{{ $t('عدد') }}</th><th class="n">{{ $t('المبلغ') }}</th><th class="n">{{ $t('العمولة') }}</th></tr></thead>
              <tbody><tr v-for="(x, k) in d.by_op" :key="k"><td>{{ OP_LABEL()[k] }}</td><td class="n">{{ x.count }}</td><td class="n">{{ fmtNum(x.amount, 2) }}</td><td class="n">{{ fmtNum(x.fees, 2) }}</td></tr></tbody>
            </table>
          </div>
        </div>
      </section>

      <section class="panel">
        <div class="panel-head"><h2>{{ $t('عِد كل محفظة') }}</h2><span class="caption t-3">{{ $t('اكتب الرصيد اللي ظاهر على الموبايل أو المكنة دلوقتي') }}</span></div>
        <div class="panel-body flush">
          <div class="tr-scroll">
            <table class="tr-table">
              <thead><tr><th>{{ $t('المحفظة') }}</th><th class="n">{{ $t('في الدفاتر') }}</th><th class="n">{{ $t('آخر رسالة') }}</th><th class="n">{{ $t('الرصيد الفعلي') }}</th><th class="n">{{ $t('الفرق') }}</th></tr></thead>
              <tbody>
                <tr v-for="w in d.wallets" :key="w.id">
                  <td><strong class="sm">{{ w.name }}</strong></td>
                  <td class="n">{{ fmtNum(w.balance, 2) }}</td>
                  <td class="n t-2">{{ w.reported_balance === null ? '—' : fmtNum(w.reported_balance, 2) }}</td>
                  <td class="n"><UiInput v-model="counted[w.id]" class="wc-in" inputmode="decimal" :aria-label="$t('رصيد {0} الفعلي', [w.name])" /></td>
                  <td class="n" :class="diff(w) > 0.004 ? 't-ok' : diff(w) < -0.004 ? 't-bad' : 't-3'">{{ counted[w.id] === '' ? '' : (diff(w) > 0 ? '+' : '') + fmtNum(diff(w), 2) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <div class="stack" style="padding:14px 18px">
            <UiSwitch v-model="fix" :label="$t('صحّح الدفاتر على الرصيد الفعلي')" :hint="$t('كل محفظة فيها فرق بتاخد عملية «تصحيح رصيد» واحدة باسمك.')" />
            <UiField :label="$t('ملاحظة')"><UiInput v-model="note" /></UiField>
            <UiButton variant="primary" icon="check" :loading="busy" :disabled="!ready" @click="close">{{ $t('اقفل اليوم') }}</UiButton>
          </div>
        </div>
      </section>

      <section class="panel">
        <div class="panel-head"><h2>{{ $t('كشف من المكنة أو البنك') }}</h2></div>
        <div class="panel-body stack">
          <p class="sm t-2" style="margin:0">{{ $t('نزّل تقرير اليوم من حساب فوري أو البنك كـ CSV، أو انسخه من إكسل. كل سطر متسجل بيتطابق، واللي ناقص بيتضاف من الشيت.') }}</p>
          <div class="tr-grid2">
            <UiField :label="$t('المحفظة')"><UiSelect v-model="st.wallet_id" :options="d.wallets.map((w: any) => ({ value: w.id, label: w.name }))" /></UiField>
          </div>
          <UiTextarea v-model="st.text" :rows="6" dir="auto" :placeholder="$t('أول سطر: المبلغ، النوع (داخل/خارج)، الرقم المرجعي، الرقم، التاريخ')" @update:model-value="st.result = null" />
          <div class="row" style="gap:8px;flex-wrap:wrap">
            <UiButton variant="outline" :loading="busy" :disabled="!stRows.length || !st.wallet_id" @click="runStatement(false)">{{ $t('طابق {0} سطر', [stRows.length]) }}</UiButton>
            <UiButton v-if="st.result?.missing?.length" variant="primary" :loading="busy" @click="runStatement(true)">{{ $t('ضيف الناقص ({0})', [st.result.missing.length]) }}</UiButton>
          </div>
          <div v-if="st.result" class="tr-sum"><span>{{ $t('متطابق') }} <b>{{ st.result.matched }}</b></span><span>{{ $t('ناقص من الدفاتر') }} <b>{{ st.result.missing?.length ?? 0 }}</b></span><span v-if="st.result.added">{{ $t('اتضاف') }} <b>{{ st.result.added }}</b></span></div>
        </div>
      </section>

      <section class="panel">
        <div class="panel-head"><h2>{{ $t('التقفيلات اللي فاتت') }}</h2></div>
        <div class="panel-body flush">
          <p v-if="!closings.length" class="nf-none">{{ $t('لسه مفيش تقفيل.') }}</p>
          <div v-for="k in closings" :key="k.id" class="nf-row"><span class="grow sm">{{ dayText(k.day) }}</span><span class="caption t-3">{{ k.by_label }}</span>
            <span class="caption">{{ k.lines.filter((l: any) => Math.abs(l.diff) >= 0.01).length ? $t('{0} فرق', [k.lines.filter((l: any) => Math.abs(l.diff) >= 0.01).length]) : $t('مظبوط') }}</span>
            <span class="tr-num">{{ fmtMoney(k.totals?.profit || 0, cur) }}</span></div>
        </div>
      </section>
    </template>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiButton, UiField, UiInput, UiSelect, UiSkeleton, UiSwitch, UiTextarea, fmtMoney, fmtNum, toast } from '../../ui';
import { api, errText } from '../../api';
import { me } from '../session';
import { t } from '../../i18n';
import { dayText } from '../bookings';
import { toNum } from '../contractors';
import { parseSheet } from '../pharmacy';
import { OP_LABEL } from '../wallets';
import '../nursery.css';
import '../day.css';
import '../trades.css';

/** The end of the day: what the wallets desk did, each wallet counted against the records, and a statement laid over them. */
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const d = ref<any>(null); const closings = ref<any[]>([]); const busy = ref(false); const fix = ref(true); const note = ref('');
const counted = reactive<Record<string, string>>({});
const diff = (w: any) => (counted[w.id] === '' || counted[w.id] === undefined ? 0 : Math.round((toNum(counted[w.id]) - w.balance) * 100) / 100);
const ready = computed(() => !!d.value?.wallets.length && d.value.wallets.every((w: any) => counted[w.id] !== '' && counted[w.id] !== undefined));
async function load() {
  try {
    d.value = await api.get('/api/v1/wallets/desk');
    for (const w of d.value.wallets) if (counted[w.id] === undefined) counted[w.id] = w.reported_balance === null ? '' : String(w.reported_balance);
    if (!st.wallet_id && d.value.wallets[0]) st.wallet_id = d.value.wallets[0].id;
    closings.value = (await api.get('/api/v1/wallets/closings')).items;
  } catch (e) { toast.error(errText(e)); }
}
async function close() {
  busy.value = true;
  try { await api.post('/api/v1/wallets/close', { lines: d.value.wallets.map((w: any) => ({ wallet_id: w.id, counted: toNum(counted[w.id]) })), fix: fix.value, note: note.value.trim() || null }); toast.success(t('اليوم اتقفل')); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
const st = reactive<any>({ wallet_id: '', text: '', result: null });
/** The statement's rows by their headers: amount, which way, reference, the other number, the time. */
const stRows = computed(() => {
  const g = parseSheet(st.text); if (g.length < 2) return [];
  const h = g[0].map((x) => x.trim().toLowerCase());
  const col = (...re: RegExp[]) => h.findIndex((x) => re.some((r) => r.test(x)));
  const ai = col(/^(amount|المبلغ|القيمة|مبلغ)$/), di = col(/^(type|direction|النوع|الاتجاه|نوع العملية)$/), ri = col(/^(ref|reference|transaction id|رقم العملية|المرجع|الرقم المرجعي)$/), ci = col(/^(phone|mobile|number|الرقم|الموبايل|رقم العميل)$/), ti = col(/^(date|time|التاريخ|الوقت)$/), fi = col(/^(fee|fees|العمولة|الرسوم)$/);
  if (ai < 0) return [];
  return g.slice(1).map((r) => {
    const amount = toNum(String(r[ai] || '').replace(/[^\d.,٠-٩-]/g, ''));
    const word = String(r[di] ?? '').trim();
    const dir = /out|debit|خارج|صادر|سحب|تحويل لعميل|دفع|شحن|سداد/i.test(word) ? 'out' : /in|credit|داخل|وارد|إيداع|ايداع/i.test(word) ? 'in' : amount < 0 ? 'out' : null;
    return { amount: Math.abs(amount), dir, reference: ri >= 0 ? r[ri] || null : null, counterparty: ci >= 0 ? r[ci] || null : null, at: ti >= 0 ? r[ti] || null : null, fee: fi >= 0 && r[fi] ? toNum(r[fi]) : null };
  }).filter((x) => x.amount > 0);
});
async function runStatement(add: boolean) {
  busy.value = true;
  try { st.result = await api.post(`/api/v1/wallets/${st.wallet_id}/statement`, { add, rows: add ? st.result.missing : stRows.value }); if (add) { toast.success(t('الناقص اتضاف')); await load(); } }
  catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
const print = () => window.print();
onMounted(load);
</script>
<style>
.wc-in{max-width:130px;margin-inline-start:auto}
.wc-in input{text-align:end;font-variant-numeric:tabular-nums}
@media print{body *{visibility:hidden}.wc-print,.wc-print *{visibility:visible}.wc-print{position:absolute;inset:0;border:0;box-shadow:none;background:#fff;color:#000}}
</style>
