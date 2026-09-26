<template>
  <div class="stack lg">
    <PageHeader :title="$t('التقسيط')" :description="$t('الدين نفسه على حساب العميل زي ما هو — الجدول هنا بيقول القسط رقم كام، بكام، ووصل ولا لأ.')">
      <template #actions>
        <UiButton v-if="canManage" variant="primary" icon="plus" @click="openNew">{{ $t('خطة تقسيط') }}</UiButton>
      </template>
    </PageHeader>

    <div v-if="totals" class="grid auto-3">
      <UiStat :label="$t('مقسّط')" :value="fmtMoney(totals.financed, currency)" icon="credit_card" tone="primary" />
      <UiStat :label="$t('تحصّل')" :value="fmtMoney(totals.collected, currency)" icon="check" tone="success" />
      <UiStat :label="$t('باقي')" :value="fmtMoney(totals.outstanding, currency)" icon="clock" :tone="totals.outstanding > 0 ? 'warning' : 'neutral'" />
    </div>

    <section class="panel">
      <UiTabs v-model="f.view" :tabs="tabs" />
      <div v-if="f.view === 'calendar'" class="panel-body flush">
        <UiTable :columns="dueColumns" :rows="calendar" :loading="loading" row-key="id" clickable @row-click="(r: any) => open(r.plan_id)">
          <template #cell-due_on="{ row }">
            <span class="stack" style="gap:0">
              <span class="sm">{{ fmtDate(row.due_on) }}</span>
              <span class="caption" :class="Number(row.days_late) > 0 ? 't-bad' : 't-3'">
                {{ Number(row.days_late) > 0 ? $t('متأخر {0} يوم', [row.days_late]) : $t('لسه معادها') }}
              </span>
            </span>
          </template>
          <template #cell-customer_name="{ row }">
            <span class="stack" style="gap:0">
              <strong class="sm">{{ row.customer_name }}</strong>
              <span class="caption t-3 mono ltr">{{ row.customer_phone || '—' }}</span>
            </span>
          </template>
          <template #cell-code="{ row }"><span class="mono ltr sm">{{ row.code }}</span></template>
          <template #cell-no="{ row }"><span class="num">{{ row.no }}</span></template>
          <template #cell-amount="{ row }">
            <span class="stack" style="gap:0">
              <span class="num">{{ fmtMoney(remain(row), currency) }}</span>
              <span v-if="Number(row.paid_amount) > 0" class="caption t-3">{{ $t('دفع {0}', [fmtMoney(row.paid_amount, currency)]) }}</span>
            </span>
          </template>
          <template #empty><UiEmpty icon="check" :title="$t('مفيش أقساط مستحقة')" :text="$t('مفيش حاجة واقعة في المدة اللي جاية.')" /></template>
        </UiTable>
      </div>
      <template v-else>
        <div class="panel-body row wrap">
          <UiInput v-model="f.q" icon="search" :placeholder="$t('رقم الخطة أو العميل')" style="max-width:280px" @enter="apply" />
          <UiButton icon="search" @click="apply">{{ $t('بحث') }}</UiButton>
        </div>
        <div class="panel-body flush">
          <UiTable :columns="columns" :rows="items" :loading="loading" row-key="id" clickable @row-click="(r: any) => open(r.id)">
            <template #cell-code="{ row }">
              <span class="stack" style="gap:0">
                <strong class="mono ltr" style="text-align:start">{{ row.code }}</strong>
                <span class="caption t-3">{{ $t('{0} شهر × {1}', [row.months, fmtMoney(row.monthly, currency)]) }}</span>
              </span>
            </template>
            <template #cell-customer_name="{ row }">
              <span class="stack" style="gap:0">
                <strong class="sm">{{ row.customer_name }}</strong>
                <span class="caption t-3 mono ltr">{{ row.customer_phone || '—' }}</span>
              </span>
            </template>
            <template #cell-total="{ row }"><span class="num">{{ fmtMoney(row.total, currency) }}</span></template>
            <template #cell-remaining="{ row }"><span class="num" :class="Number(row.remaining) > 0 ? 't-bad' : 't-ok'">{{ fmtMoney(row.remaining, currency) }}</span></template>
            <template #cell-next_due="{ row }">
              <span v-if="row.next_due" class="stack" style="gap:0">
                <span class="sm">{{ fmtDate(row.next_due) }}</span>
                <span v-if="row.late_count" class="caption t-bad">{{ $t('{0} قسط متأخر', [row.late_count]) }}</span>
              </span>
              <span v-else class="t-3">—</span>
            </template>
            <template #cell-status="{ row }"><UiBadge :tone="TONE[row.status]" dot>{{ PLAN_STATUS[row.status] }}</UiBadge></template>
            <template #empty><UiEmpty icon="credit_card" :title="$t('مفيش خطط تقسيط')" :text="$t('اعمل خطة لعميل عنده حساب، وحدد المقدم وعدد الشهور.')" /></template>
          </UiTable>
        </div>
        <div class="panel-foot">
          <span class="caption t-3">{{ $t('{0} خطة', [total]) }}</span>
          <UiPagination :offset="offset" :limit="limit" :count="items.length" :total="total" @change="(o: number) => { offset = o; reload(); }" />
        </div>
      </template>
    </section>

    <UiDrawer :open="!!detail" :title="detail?.plan?.code || ''" :subtitle="detail?.plan?.customer_name || ''" width="640px" @close="detail = null">
      <div v-if="detail" class="stack lg">
        <div class="row">
          <UiBadge :tone="TONE[detail.plan.status]" dot>{{ PLAN_STATUS[detail.plan.status] }}</UiBadge>
          <UiBadge v-if="Number(detail.plan.fee_pct) > 0" tone="neutral">{{ $t('مصاريف {0}%', [detail.plan.fee_pct]) }}</UiBadge>
        </div>
        <dl class="kv">
          <dt>{{ $t('المقسّط') }}</dt><dd class="num">{{ fmtMoney(detail.plan.total, currency) }}</dd>
          <dt>{{ $t('اتحصّل') }}</dt><dd class="num">{{ fmtMoney(detail.plan.paid_total, currency) }}</dd>
          <dt>{{ $t('باقي') }}</dt><dd class="num" :class="Number(detail.plan.remaining) > 0 ? 't-bad' : 't-ok'">{{ fmtMoney(detail.plan.remaining, currency) }}</dd>
          <dt>{{ $t('المقدم') }}</dt><dd class="num">{{ fmtMoney(detail.plan.down_payment, currency) }}</dd>
          <dt>{{ $t('القسط الشهري') }}</dt><dd class="num">{{ fmtMoney(detail.plan.monthly, currency) }}</dd>
          <dt>{{ $t('أول قسط') }}</dt><dd>{{ fmtDate(detail.plan.first_due_on) }}</dd>
          <template v-if="detail.plan.sale_code"><dt>{{ $t('الفاتورة') }}</dt><dd class="mono ltr">{{ detail.plan.sale_code }}</dd></template>
          <template v-if="detail.plan.guarantor?.name">
            <dt>{{ $t('الضامن') }}</dt><dd>{{ detail.plan.guarantor.name }}<template v-if="detail.plan.guarantor.phone"> · <span class="mono ltr">{{ detail.plan.guarantor.phone }}</span></template></dd>
          </template>
          <template v-if="detail.plan.note"><dt>{{ $t('ملاحظة') }}</dt><dd>{{ detail.plan.note }}</dd></template>
        </dl>

        <section class="panel">
          <div class="panel-head"><h2>{{ $t('الجدول') }}</h2></div>
          <div class="panel-body flush">
            <div v-for="d in detail.dues" :key="d.id" class="p-row">
              <span class="num t-3" style="min-width:2.5ch">{{ d.no }}</span>
              <span class="stack grow" style="gap:0">
                <span class="sm">{{ fmtDate(d.due_on) }}</span>
                <span v-if="d.paid_at" class="caption t-3">{{ $t('اتدفع {0}', [fmtDate(d.paid_at, true)]) }}</span>
              </span>
              <span class="num sm">{{ fmtMoney(d.amount, currency) }}</span>
              <UiBadge :tone="DUE_TONE[d.status]" dot>{{ DUE_STATUS[d.status] }}</UiBadge>
            </div>
          </div>
        </section>
      </div>
      <template v-if="detail && canManage" #footer>
        <template v-if="detail.plan.status === 'active'">
          <UiButton variant="primary" icon="cash" @click="openPay">{{ $t('تحصيل قسط') }}</UiButton>
          <UiButton variant="danger" icon="ban" @click="mark('defaulted')">{{ $t('متعثرة') }}</UiButton>
        </template>
        <UiButton v-else-if="detail.plan.status === 'defaulted'" icon="refresh" @click="mark('active')">{{ $t('رجّعها شغالة') }}</UiButton>
      </template>
    </UiDrawer>

    <UiModal :open="formOpen" :title="$t('خطة تقسيط جديدة')" width="680px" @close="formOpen = false">
      <div class="stack">
        <UiField :label="$t('العميل')" required v-slot="x"><UiInput :id="x.id" v-model="customerQ" icon="search" :placeholder="$t('ابحث بالاسم أو الرقم')" @enter="findCustomers" /></UiField>
        <div v-if="customerHits.length" class="row wrap">
          <button v-for="cu in customerHits" :key="cu.id" type="button" class="chip" :class="{ on: form.customer_id === cu.id }" @click="form.customer_id = cu.id; form.customer_name = cu.name">{{ cu.name }} · {{ cu.phone }}</button>
        </div>
        <p v-if="form.customer_name" class="caption t-3">{{ $t('للعميل: {0}', [form.customer_name]) }}</p>
        <div class="form-grid">
          <UiField :label="$t('إجمالي المقسّط')" required :hint="$t('المبلغ بعد المقدم.')" v-slot="x"><UiInput :id="x.id" v-model.number="form.total" type="number" min="1" inputmode="decimal" /></UiField>
          <UiField :label="$t('المقدم')" v-slot="x"><UiInput :id="x.id" v-model.number="form.down_payment" type="number" min="0" inputmode="decimal" /></UiField>
          <UiField :label="$t('عدد الشهور')" required v-slot="x"><UiInput :id="x.id" v-model.number="form.months" type="number" min="1" max="60" /></UiField>
          <UiField :label="$t('مصاريف %')" v-slot="x"><UiInput :id="x.id" v-model.number="form.fee_pct" type="number" min="0" max="100" /></UiField>
          <UiField :label="$t('أول قسط')" required v-slot="x"><UiInput :id="x.id" v-model="form.first_due_on" type="date" /></UiField>
        </div>
        <UiAlert v-if="preview" tone="info">{{ $t('حوالي {0} في الشهر على {1} شهر.', [fmtMoney(preview, currency), form.months]) }}</UiAlert>
        <div class="stack">
          <h3 class="caption t-3">{{ $t('ضامن (لو فيه)') }}</h3>
          <div class="form-grid">
            <UiField :label="$t('اسم الضامن')" v-slot="x"><UiInput :id="x.id" v-model="form.g_name" /></UiField>
            <UiField :label="$t('تليفونه')" v-slot="x"><UiInput :id="x.id" v-model="form.g_phone" type="tel" mono /></UiField>
            <UiField :label="$t('الرقم القومي')" v-slot="x"><UiInput :id="x.id" v-model="form.g_id" mono /></UiField>
            <UiField :label="$t('العنوان')" v-slot="x"><UiInput :id="x.id" v-model="form.g_address" /></UiField>
          </div>
        </div>
        <UiField :label="$t('ملاحظة')" v-slot="x"><UiInput :id="x.id" v-model="form.note" /></UiField>
      </div>
      <template #footer>
        <UiButton variant="primary" :loading="busy === 'save'" :disabled="!formValid" @click="save">{{ $t('عمل الخطة') }}</UiButton>
        <UiButton variant="ghost" @click="formOpen = false">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>

    <UiModal :open="payOpen" :title="$t('تحصيل قسط')" @close="payOpen = false">
      <div class="stack">
        <div class="form-grid">
          <UiField :label="$t('المبلغ')" required v-slot="x"><UiInput :id="x.id" v-model.number="pay.amount" type="number" min="0" inputmode="decimal" /></UiField>
          <UiField :label="$t('الطريقة')" v-slot="x"><UiSelect :id="x.id" v-model="pay.method" :options="methodOptions" /></UiField>
        </div>
        <UiSwitch v-if="pay.method === 'cash'" v-model="pay.from_drawer" :label="$t('الكاش داخل الدرج')" :hint="$t('لو مقفول، الفلوس بتتسجل على حساب العميل بس.')" />
        <UiField :label="$t('ملاحظة')" v-slot="x"><UiInput :id="x.id" v-model="pay.note" /></UiField>
      </div>
      <template #footer>
        <UiButton variant="primary" :loading="busy === 'pay'" :disabled="!(Number(pay.amount) > 0)" @click="submitPay">{{ $t('تحصيل') }}</UiButton>
        <UiButton variant="ghost" @click="payOpen = false">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiAlert, UiBadge, UiButton, UiDrawer, UiEmpty, UiField, UiInput, UiModal, UiPagination, UiSelect, UiStat, UiSwitch, UiTable, UiTabs, fmtDate, fmtMoney, toast } from '../../ui';
import { api, errText, qs as query } from '../../api';
import { can, me } from '../session';
import { useQueryState } from '../../shell/useQuery';
import { t } from '../../i18n';

const PLAN_STATUS: Record<string, string> = { active: t('شغالة'), settled: t('اتسددت'), defaulted: t('متعثرة'), cancelled: t('ملغية') };
const TONE: Record<string, any> = { active: 'primary', settled: 'success', defaulted: 'danger', cancelled: 'neutral' };
const DUE_STATUS: Record<string, string> = { due: t('مستحق'), partial: t('جزئي'), paid: t('اتدفع'), waived: t('اتسامح فيه') };
const DUE_TONE: Record<string, any> = { due: 'neutral', partial: 'warning', paid: 'success', waived: 'info' };

const customerQ = ref(''); const customerHits = ref<any[]>([]);
const f = useQueryState({ view: 'active', q: '' });
const items = ref<any[]>([]); const calendar = ref<any[]>([]); const total = ref(0); const totals = ref<any>(null);
const loading = ref(true); const busy = ref('');
const limit = 50; const offset = ref(0);
const detail = ref<any>(null); const formOpen = ref(false); const payOpen = ref(false);
const form = reactive<any>({ customer_id: '', customer_name: '', total: 0, down_payment: 0, months: 6, fee_pct: 0, first_due_on: '', g_name: '', g_phone: '', g_id: '', g_address: '', note: '' });
const pay = reactive<any>({ amount: 0, method: 'cash', from_drawer: true, note: '' });

const currency = computed(() => me.value?.tenant.currency || 'EGP');
const canManage = computed(() => can('customer.credit'));
const methodOptions = computed(() => [
  { value: 'cash', label: t('كاش') }, { value: 'card', label: t('فيزا') },
  { value: 'wallet', label: t('محفظة') }, { value: 'transfer', label: t('تحويل') },
]);
const tabs = computed(() => [
  { key: 'active', label: PLAN_STATUS.active },
  { key: 'late', label: t('متأخر') },
  { key: 'calendar', label: t('الشهر الجاي') },
  { key: 'settled', label: PLAN_STATUS.settled },
  { key: '', label: t('الكل') },
]);
const columns = computed(() => [
  { key: 'code', label: t('الخطة'), width: '150px' },
  { key: 'customer_name', label: t('العميل') },
  { key: 'total', label: t('المقسّط'), num: true, align: 'end' as const, width: '120px' },
  { key: 'remaining', label: t('باقي'), num: true, align: 'end' as const, width: '120px' },
  { key: 'next_due', label: t('القسط الجاي'), width: '150px' },
  { key: 'status', label: t('الحالة'), width: '110px' },
]);
const dueColumns = computed(() => [
  { key: 'due_on', label: t('المعاد'), width: '150px' },
  { key: 'customer_name', label: t('العميل') },
  { key: 'code', label: t('الخطة'), width: '130px' },
  { key: 'no', label: t('القسط'), num: true, align: 'end' as const, width: '80px' },
  { key: 'amount', label: t('المطلوب'), num: true, align: 'end' as const, width: '140px' },
]);
const preview = computed(() => {
  const n = Number(form.months) || 0; const tot = Number(form.total) || 0;
  if (n < 1 || tot <= 0) return 0;
  return Math.round((tot * (1 + (Number(form.fee_pct) || 0) / 100) / n) * 100) / 100;
});
const formValid = computed(() => !!form.customer_id && Number(form.total) > 0 && Number(form.months) >= 1 && !!form.first_due_on);

function remain(d: any) { return Math.round((Number(d.amount) - Number(d.paid_amount)) * 100) / 100; }

async function reload() {
  loading.value = true;
  try {
    if (f.value.view === 'calendar') {
      const r = await api.get('/api/v1/installments/calendar' + query({ days: 30 }));
      calendar.value = r.items;
    } else {
      const p: any = { q: f.value.q, limit, offset: offset.value };
      if (f.value.view === 'late') { p.late = true; p.status = 'active'; } else if (f.value.view) p.status = f.value.view;
      const r = await api.get('/api/v1/installments' + query(p));
      items.value = r.items; total.value = r.total; totals.value = r.totals;
    }
  } catch (e) { toast.error(errText(e)); } finally { loading.value = false; }
}
function apply() { offset.value = 0; reload(); }
function openNew() {
  const d = new Date(); d.setMonth(d.getMonth() + 1);
  customerQ.value = ''; customerHits.value = [];
  Object.assign(form, { customer_id: '', customer_name: '', total: 0, down_payment: 0, months: 6, fee_pct: 0, first_due_on: d.toISOString().slice(0, 10), g_name: '', g_phone: '', g_id: '', g_address: '', note: '' });
  formOpen.value = true;
}
async function findCustomers() {
  if (!customerQ.value.trim()) return;
  try { customerHits.value = (await api.get('/api/v1/customers/search' + query({ q: customerQ.value.trim() }))).items; }
  catch (e) { toast.error(errText(e)); }
}
async function save() {
  busy.value = 'save';
  try {
    const g = form.g_name.trim() || form.g_phone.trim()
      ? { name: form.g_name.trim() || null, phone: form.g_phone.trim() || null, id_number: form.g_id.trim() || null, address: form.g_address.trim() || null }
      : null;
    const r = await api.post('/api/v1/installments', {
      customer_id: form.customer_id, total: Number(form.total), down_payment: Number(form.down_payment) || 0,
      months: Number(form.months), fee_pct: Number(form.fee_pct) || 0, first_due_on: form.first_due_on,
      guarantor: g, note: form.note.trim() || null,
    });
    formOpen.value = false; toast.success(t('الخطة {0} اتعملت', [r.plan.code])); detail.value = r; await reload();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function open(id: string) {
  try { detail.value = await api.get(`/api/v1/installments/${id}`); } catch (e) { toast.error(errText(e)); }
}
function openPay() {
  const next = (detail.value.dues || []).find((d: any) => d.status === 'due' || d.status === 'partial');
  Object.assign(pay, { amount: next ? remain(next) : Number(detail.value.plan.monthly), method: 'cash', from_drawer: true, note: '' });
  payOpen.value = true;
}
async function submitPay() {
  busy.value = 'pay';
  try {
    detail.value = await api.post(`/api/v1/installments/${detail.value.plan.id}/pay`, {
      amount: Number(pay.amount), method: pay.method, from_drawer: pay.method === 'cash' ? pay.from_drawer : false,
      note: pay.note.trim() || null,
    });
    payOpen.value = false; toast.success(t('اتحصّل')); await reload();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function mark(status: string) {
  try {
    detail.value = await api.post(`/api/v1/installments/${detail.value.plan.id}/status`, { status, note: status === 'defaulted' ? t('اتعلمت متعثرة') : t('رجعت شغالة') });
    await reload();
  } catch (e) { toast.error(errText(e)); }
}
watch(() => f.value.view, () => { offset.value = 0; reload(); });
reload();
</script>
