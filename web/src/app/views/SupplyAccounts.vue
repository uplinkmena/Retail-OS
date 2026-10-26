<template>
  <div class="stack lg">
    <PageHeader :title="$t('عملاء التوريد')" :description="$t('كل كافيه أو محل بياخد كل يوم: كمياته لكل يوم في الأسبوع، سعره، وحسابه.')">
      <template #actions><UiButton v-if="can('supply.manage')" variant="primary" icon="plus" @click="openAcc()">{{ $t('عميل توريد جديد') }}</UiButton></template>
    </PageHeader>
    <UiSkeleton v-if="!items" :lines="6" />
    <UiEmpty v-else-if="!items.length" icon="truck" :title="$t('لسه مفيش عملاء توريد')" :text="$t('مثال: كافيه النيل بياخد 100 فينو و 200 بلدي كل يوم، والجمعة الضعف.')" />
    <div v-else class="sa-cards">
      <article v-for="a in items" :key="a.id" class="panel" :class="{ paused: a.status === 'paused' }">
        <div class="panel-body stack sm-gap">
          <div class="row between" style="gap:8px">
            <span class="stack" style="gap:0"><strong>{{ a.customer }}</strong><span class="caption t-3">{{ [a.route, a.deliver_at, a.phone].filter(Boolean).join(' · ') }}</span></span>
            <UiButton v-if="can('supply.manage')" size="sm" variant="ghost" icon="edit" :aria-label="$t('تعديل')" @click="openAcc(a)" />
          </div>
          <div class="sd-lines"><span v-for="l in a.lines" :key="l.id" class="sd-line">{{ l.name }} <strong class="num">{{ weekText(l.qty) }}</strong></span><span v-if="!a.lines.length" class="caption t-bad">{{ $t('لسه مفيش كميات') }}</span></div>
          <div class="row between sm"><span class="t-2">{{ $t('عليه') }}</span><strong class="num" :class="a.balance > 0 ? 't-bad' : 't-ok'">{{ fmtMoney(a.balance, cur) }} <span class="caption t-3">/ {{ fmtMoney(a.credit_limit, cur) }}</span></strong></div>
          <div class="row" style="gap:6px;flex-wrap:wrap">
            <UiButton v-if="can('supply.manage')" size="sm" icon="calendar" @click="openLines(a)">{{ $t('الكميات') }}</UiButton>
            <UiButton size="sm" variant="ghost" icon="file" @click="openStatement(a)">{{ $t('كشف الحساب') }}</UiButton>
            <UiButton v-if="a.balance > 0 && can('customer.credit')" size="sm" variant="ghost" icon="cash" @click="collect(a)">{{ $t('تحصيل') }}</UiButton>
          </div>
          <UiBadge v-if="a.status === 'paused'" tone="neutral" dot>{{ $t('متوقف') }}</UiBadge>
        </div>
      </article>
    </div>

    <!-- an account -->
    <UiModal :open="accOpen" :title="ac.id ? $t('تعديل {0}', [ac.name]) : $t('عميل توريد جديد')" @close="accOpen = false">
      <div class="stack">
        <div class="form-grid">
          <UiField :label="$t('اسم المكان')" v-slot="x"><UiInput :id="x.id" v-model="ac.name" :placeholder="$t('كافيه النيل')" /></UiField>
          <UiField :label="$t('الموبايل')" v-slot="x"><UiInput :id="x.id" v-model="ac.phone" dir="ltr" inputmode="tel" /></UiField>
          <UiField :label="$t('الخط')" :hint="$t('الأماكن اللي المندوب بيلفّها مع بعض')" v-slot="x"><UiInput :id="x.id" v-model="ac.route" :placeholder="$t('خط مدينة نصر')" list="sa-routes" /></UiField>
          <UiField :label="$t('ميعاد التسليم')" v-slot="x"><UiInput :id="x.id" v-model="ac.deliver_at" type="time" dir="ltr" /></UiField>
          <UiField :label="$t('خصم على الأسعار %')" v-slot="x"><UiInput :id="x.id" v-model="ac.discount_pct" type="number" dir="ltr" /></UiField>
          <UiField :label="$t('أقصى مبلغ عليه (الحد)')" :hint="$t('الكشف مابيطلعش لو هيعدّي الحد')" v-slot="x"><UiInput :id="x.id" v-model="ac.credit_limit" type="number" dir="ltr" /></UiField>
        </div>
        <UiField :label="$t('العنوان')" v-slot="x"><UiInput :id="x.id" v-model="ac.address" /></UiField>
        <UiSwitch v-model="ac.takes_returns" :label="$t('بيرجّع البايت تاني يوم')" />
        <UiSwitch v-if="ac.id" :model-value="ac.status === 'paused'" :label="$t('متوقف مؤقتًا')" @update:model-value="(v: boolean) => (ac.status = v ? 'paused' : 'active')" />
        <datalist id="sa-routes"><option v-for="r in routes" :key="r" :value="r" /></datalist>
      </div>
      <template #footer><UiButton variant="primary" icon="check" :disabled="(ac.name || '').trim().length < 2 || !(Number(ac.credit_limit) > 0)" :loading="busy === 'acc'" @click="saveAcc">{{ $t('حفظ') }}</UiButton></template>
    </UiModal>

    <!-- the standing order -->
    <UiModal :open="!!linesFor" :title="linesFor ? $t('كميات {0}', [linesFor.customer]) : ''" size="lg" @close="linesFor = null">
      <div v-if="linesFor" class="stack">
        <div class="sa-wrap">
          <table class="sa-table">
            <thead><tr><th>{{ $t('الصنف') }}</th><th v-for="w in WEEK" :key="w.key" class="num">{{ w.label }}</th><th class="num">{{ $t('سعر خاص') }}</th><th></th></tr></thead>
            <tbody>
              <tr v-for="(l, i) in lines" :key="l.variant_id">
                <td class="sm">{{ l.name }}<div class="caption t-3 num">{{ fmtMoney(l.list_price, cur) }}</div></td>
                <td v-for="w in WEEK" :key="w.key"><input v-model="l.qty[w.key]" type="number" min="0" class="sa-in" dir="ltr" :aria-label="`${l.name} ${w.label}`" /></td>
                <td><input v-model="l.price" type="number" min="0" step="0.05" class="sa-in" dir="ltr" :placeholder="$t('عادي')" :aria-label="$t('سعر خاص')" /></td>
                <td><button type="button" class="lc-x" :aria-label="$t('شيل')" @click="lines.splice(i, 1)"><UiIcon name="close" :size="14" /></button></td>
              </tr>
            </tbody>
          </table>
        </div>
        <div class="row" style="gap:8px;flex-wrap:wrap">
          <UiSelect v-model="addId" :options="[{ value: '', label: $t('+ ضيف صنف') }, ...products.filter((p) => !lines.some((l) => l.variant_id === p.variant_id)).map((p) => ({ value: p.variant_id, label: p.name }))]" :aria-label="$t('ضيف صنف')" style="max-width:300px" />
          <span class="caption t-3">{{ $t('اكتب الكمية في أول يوم، واضغط «نفس الكمية كل يوم» لو ثابتة.') }}</span>
          <UiButton size="sm" variant="ghost" @click="sameAll">{{ $t('نفس الكمية كل يوم') }}</UiButton>
        </div>
      </div>
      <template #footer><UiButton variant="primary" icon="check" :loading="busy === 'lines'" @click="saveLines">{{ $t('حفظ') }}</UiButton></template>
    </UiModal>

    <!-- the month -->
    <UiDrawer :open="!!st" :title="st ? $t('كشف حساب {0}', [st.account.customer]) : ''" :subtitle="st ? monthName(month) : ''" width="460px" @close="st = null">
      <div v-if="st" class="stack">
        <div class="row between"><UiButton size="sm" variant="ghost" icon="chevron" class="ec-prev" @click="shiftStatement(-1)">{{ $t('اللي فات') }}</UiButton><UiButton size="sm" variant="ghost" @click="shiftStatement(1)">{{ $t('اللي بعده') }}</UiButton></div>
        <dl class="kv">
          <dt>{{ $t('اتورّد ({0} يوم)', [st.totals.days]) }}</dt><dd class="num">{{ fmtMoney(st.totals.delivered, cur) }}</dd>
          <dt>{{ $t('رجع بايت') }}</dt><dd class="num">− {{ fmtMoney(st.totals.returned, cur) }}</dd>
          <dt>{{ $t('دفع الشهر ده') }}</dt><dd class="num">{{ fmtMoney(st.totals.paid, cur) }}</dd>
          <dt><strong>{{ $t('عليه دلوقتي') }}</strong></dt><dd class="num"><strong>{{ fmtMoney(st.account.balance, cur) }}</strong></dd>
        </dl>
        <div v-for="r in st.runs" :key="r.id" class="row between sm" style="padding:6px 0;border-bottom:1px dashed var(--line)">
          <span>{{ dayText(r.day, true) }}</span>
          <span v-if="r.status === 'delivered'" class="num">{{ fmtMoney(r.total, cur) }}<template v-if="r.returned_total > 0"> <span class="t-3">− {{ fmtMoney(r.returned_total, cur) }}</span></template></span>
          <span v-else class="caption t-3">{{ r.status === 'skipped' ? $t('ماخدش') : $t('لسه') }}</span>
        </div>
      </div>
    </UiDrawer>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiBadge, UiButton, UiDrawer, UiEmpty, UiField, UiIcon, UiInput, UiModal, UiSelect, UiSkeleton, UiSwitch, fmtMoney, prompt, storeDay, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { dayText, monthName, shiftMonth } from '../bookings';
import '../bookings.css';

/** The cafés and grocers on daily supply: who they are, what they take each weekday, at what price, and what they owe. */
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
// the week as an Egyptian calendar reads it; keys are PostgreSQL's day numbers (0 = Sunday)
const WEEK = computed(() => [{ key: '6', label: t('سبت') }, { key: '0', label: t('حد') }, { key: '1', label: t('اتنين') }, { key: '2', label: t('تلات') }, { key: '3', label: t('أربع') }, { key: '4', label: t('خميس') }, { key: '5', label: t('جمعة') }]);
const items = ref<any[] | null>(null); const busy = ref('');
const routes = computed(() => [...new Set((items.value || []).map((a) => a.route).filter(Boolean))]);
const weekText = (q: any) => { const v = WEEK.value.map((w) => Number(q?.[w.key] || 0)); return v.every((x) => x === v[0]) ? String(v[0]) : `${Math.min(...v)}–${Math.max(...v)}`; };
async function load() { try { items.value = (await api.get('/api/v1/supply/accounts')).items; } catch (e) { toast.error(errText(e)); items.value = []; } }

// an account
const accOpen = ref(false); const ac = reactive<any>({});
function openAcc(a?: any) {
  Object.assign(ac, a ? { id: a.id, name: a.customer, phone: a.phone || '', address: a.address || '', route: a.route || '', deliver_at: a.deliver_at || '', discount_pct: String(a.discount_pct), credit_limit: String(a.credit_limit), takes_returns: a.takes_returns, status: a.status, sort: a.sort }
    : { id: '', name: '', phone: '', address: '', route: '', deliver_at: '07:00', discount_pct: '0', credit_limit: '5000', takes_returns: true, status: 'active', sort: 0 });
  accOpen.value = true;
}
async function saveAcc() {
  busy.value = 'acc';
  const body = { name: ac.name.trim(), phone: ac.phone.trim() || null, address: ac.address.trim() || null, route: ac.route.trim() || null, deliver_at: ac.deliver_at || null, discount_pct: Number(ac.discount_pct) || 0,
    credit_limit: Number(ac.credit_limit) || 0, takes_returns: !!ac.takes_returns, status: ac.status, sort: Number(ac.sort) || 0 };
  try {
    if (ac.id) await api.put(`/api/v1/supply/accounts/${ac.id}`, body);
    else { const a = await api.post('/api/v1/supply/accounts', body); accOpen.value = false; await load(); const full = items.value?.find((x) => x.id === a.id); if (full) openLines(full); toast.success(t('اتحفظ — حط كمياته')); return; }
    accOpen.value = false; toast.success(t('اتحفظ')); await load();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}

// the standing order
const linesFor = ref<any>(null); const lines = ref<any[]>([]); const products = ref<any[]>([]); const addId = ref('');
async function openLines(a: any) {
  if (!products.value.length) { try { products.value = (await api.get('/api/v1/supply/products')).items; } catch { products.value = []; } }
  lines.value = a.lines.map((l: any) => ({ variant_id: l.variant_id, name: l.name, list_price: l.list_price, price: l.price == null ? '' : String(l.price), qty: Object.fromEntries(WEEK.value.map((w) => [w.key, String(l.qty?.[w.key] ?? '')])) }));
  linesFor.value = a;
}
watch(addId, (v) => {
  if (!v) return;
  const p = products.value.find((x) => x.variant_id === v);
  if (p) lines.value.push({ variant_id: v, name: p.name, list_price: p.price, price: '', qty: Object.fromEntries(WEEK.value.map((w) => [w.key, ''])) });
  addId.value = '';
});
function sameAll() { for (const l of lines.value) { const first = l.qty[WEEK.value[0].key]; if (first !== '') for (const w of WEEK.value) l.qty[w.key] = first; } }
async function saveLines() {
  busy.value = 'lines';
  try {
    await api.put(`/api/v1/supply/accounts/${linesFor.value.id}/lines`, { lines: lines.value.map((l) => ({ variant_id: l.variant_id, price: l.price === '' ? null : Number(l.price), qty: Object.fromEntries(Object.entries(l.qty).map(([k, v]) => [k, Number(v) || 0])) })) });
    linesFor.value = null; toast.success(t('اتحفظ')); await load();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}

// the statement and collecting
const st = ref<any>(null); const month = ref(storeDay(tz.value).slice(0, 7)); let stFor: any = null;
async function openStatement(a: any) { stFor = a; month.value = storeDay(tz.value).slice(0, 7); await loadStatement(); }
async function loadStatement() { try { st.value = await api.get(`/api/v1/supply/accounts/${stFor.id}/statement?month=${month.value}`); } catch (e) { toast.error(errText(e)); } }
function shiftStatement(n: number) { month.value = shiftMonth(month.value, n); loadStatement(); }
async function collect(a: any) {
  const v = await prompt({ title: t('تحصيل من {0}', [a.customer]), label: t('المبلغ (عليه {0})', [fmtMoney(a.balance, cur.value)]), confirmLabel: t('حصّل') });
  if (!v || !(Number(v) > 0)) return;
  try { await api.post(`/api/v1/customers/${a.customer_id}/payments`, { amount: Number(v), method: 'cash', note: t('تحصيل توريد') }); toast.success(t('اتحصّل')); await load(); } catch (e) { toast.error(errText(e)); }
}
onMounted(load);
</script>
<style>
.sa-cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,340px),1fr));gap:14px;align-items:start}
.sa-cards .paused{opacity:.65}
.sa-wrap{overflow-x:auto}
.sa-table{width:100%;border-collapse:collapse;min-width:640px}
.sa-table th,.sa-table td{padding:6px 4px;border-bottom:1px solid var(--line);text-align:start}
.sa-table th{font-size:12px;color:var(--ink-3);font-weight:600}
.sa-in{width:58px;height:32px;border-radius:6px;border:1px solid var(--line-strong);background:var(--tile);color:var(--ink);text-align:center}
.sd-lines{display:flex;gap:6px;flex-wrap:wrap}
.sd-line{font-size:var(--fs-sm);padding:3px 10px;border-radius:99px;background:var(--tile-2)}
.lc-x{width:28px;height:28px;border:0;border-radius:50%;background:transparent;color:var(--ink-3);display:grid;place-items:center}
</style>
