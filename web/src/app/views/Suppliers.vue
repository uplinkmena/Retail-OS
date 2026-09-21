<template>
  <div class="stack lg">
    <PageHeader :title="$t('الموردون')" :description="$t('مين بتشتري منه، ومناديبهم، وحساب كل واحد بالقرش — كل حركة سطر في دفتر مايتعدلش.')">
      <template #actions>
        <UiButton v-if="canManage" variant="primary" icon="plus" @click="openForm()">{{ $t('مورد جديد') }}</UiButton>
        <UiButton v-if="hasModule('purchasing')" to="/purchases" variant="outline" icon="truck">{{ $t('طلبات الشراء') }}</UiButton>
      </template>
    </PageHeader>

    <div class="grid auto-2">
      <UiStat :label="$t('الموردون')" :value="fmtNum(total)" icon="building" />
      <UiStat :label="$t('المستحق عليك')" :value="fmtMoney(owed, currency)" icon="wallet" :tone="owed > 0 ? 'warning' : 'success'" />
    </div>

    <section class="panel">
      <div class="panel-body row wrap">
        <UiInput v-model="f.q" icon="search" :placeholder="$t('الاسم أو الكود أو التليفون')" style="max-width:280px" @enter="apply" />
        <UiSwitch v-model="f.owed" :label="$t('اللي ليهم فلوس بس')" @update:model-value="apply" />
        <UiButton icon="search" @click="apply">{{ $t('بحث') }}</UiButton>
      </div>
      <div class="panel-body flush">
        <UiTable :columns="columns" :rows="items" :loading="loading" row-key="id" clickable @row-click="(r: any) => open(r.id)">
          <template #cell-name="{ row }">
            <span class="stack" style="gap:0">
              <strong class="sm">{{ row.name }}</strong>
              <span class="caption t-3"><span class="mono ltr">{{ row.code }}</span><template v-if="row.contact_name"> · {{ row.contact_name }}</template></span>
            </span>
          </template>
          <template #cell-phone="{ row }"><span class="mono ltr sm">{{ row.phone || '—' }}</span></template>
          <template #cell-terms="{ row }">
            <span class="sm">{{ TERMS[row.terms] }}<template v-if="row.terms === 'credit' && row.credit_days"> · {{ $t('{0} يوم', [row.credit_days]) }}</template></span>
          </template>
          <template #cell-balance="{ row }"><span class="num" :class="Number(row.balance) > 0 ? 't-bad' : ''">{{ fmtMoney(row.balance, currency) }}</span></template>
          <template #cell-status="{ row }"><UiBadge :tone="row.status === 'active' ? 'success' : 'neutral'" dot>{{ row.status === 'active' ? $t('شغّال') : $t('موقوف') }}</UiBadge></template>
          <template #empty><UiEmpty icon="building" :title="$t('مفيش موردين')" :text="$t('ضيف المورد بالاسم والتليفون، وبعدها تقدر تبعتله طلب شراء على واتساب.')" /></template>
        </UiTable>
      </div>
      <div class="panel-foot">
        <span class="caption t-3">{{ $t('{0} مورد', [total]) }}</span>
        <UiPagination :offset="offset" :limit="limit" :count="items.length" :total="total" @change="(o: number) => { offset = o; reload(); }" />
      </div>
    </section>

    <UiDrawer :open="!!detail" :title="detail?.supplier?.name || ''" :subtitle="detail?.supplier?.code || ''" width="700px" @close="detail = null">
      <div v-if="detail" class="stack lg">
        <div class="grid auto-3">
          <UiStat :label="$t('المستحق عليك')" :value="fmtMoney(detail.supplier.balance, currency)" :tone="Number(detail.supplier.balance) > 0 ? 'warning' : 'success'" />
          <UiStat :label="$t('طلبات مكتملة')" :value="fmtNum(detail.supplier.orders_count)" />
          <UiStat :label="$t('إجمالي المشتريات')" :value="fmtMoney(detail.supplier.total_purchased, currency)" />
        </div>
        <dl class="kv">
          <dt>{{ $t('التليفون') }}</dt><dd class="mono ltr">{{ detail.supplier.phone || '—' }}</dd>
          <dt>{{ $t('الشروط') }}</dt><dd>{{ TERMS[detail.supplier.terms] }}<template v-if="detail.supplier.terms === 'credit'"> · {{ $t('{0} يوم', [detail.supplier.credit_days]) }}</template></dd>
          <dt>{{ $t('مدة التوريد') }}</dt><dd>{{ detail.supplier.lead_time_days ? $t('{0} يوم', [detail.supplier.lead_time_days]) : '—' }}</dd>
          <dt>{{ $t('أقل طلب') }}</dt><dd class="num">{{ Number(detail.supplier.min_order) > 0 ? fmtMoney(detail.supplier.min_order, currency) : '—' }}</dd>
          <template v-if="detail.supplier.address"><dt>{{ $t('العنوان') }}</dt><dd>{{ detail.supplier.address }}</dd></template>
          <template v-if="detail.supplier.note"><dt>{{ $t('ملاحظة') }}</dt><dd>{{ detail.supplier.note }}</dd></template>
        </dl>

        <section class="panel">
          <div class="panel-head">
            <h2>{{ $t('مناديب المورد') }}</h2>
            <UiButton v-if="canManage" size="sm" icon="plus" @click="repOpen = true">{{ $t('ضيف مندوب') }}</UiButton>
          </div>
          <div class="panel-body flush">
            <p v-if="!detail.reps.length" class="p-row caption t-3">{{ $t('مفيش مناديب متسجلين. المندوب هو اللي بترد عليه وقت الطلب.') }}</p>
            <div v-for="r in detail.reps" :key="r.id" class="p-row">
              <span class="grow">
                <strong class="sm">{{ r.name }}</strong>
                <UiBadge v-if="r.is_primary" tone="info">{{ $t('الأساسي') }}</UiBadge><br>
                <span class="caption t-3 mono ltr">{{ r.phone || '—' }}</span>
                <span v-if="r.title" class="caption t-3"> · {{ r.title }}</span>
              </span>
              <UiButton v-if="canManage" size="sm" variant="ghost" icon="trash" :aria-label="$t('حذف')" @click="removeRep(r)" />
            </div>
          </div>
        </section>

        <section class="panel">
          <div class="panel-head">
            <h2>{{ $t('دفتر الحساب') }}</h2>
            <div class="row">
              <UiButton v-if="canManage" size="sm" icon="wallet" @click="openPay()">{{ $t('سدد') }}</UiButton>
              <UiButton v-if="canManage" size="sm" variant="outline" icon="edit" @click="openEntry()">{{ $t('حركة') }}</UiButton>
            </div>
          </div>
          <div class="panel-body flush">
            <p v-if="!detail.ledger.length" class="p-row caption t-3">{{ $t('مفيش حركات على الحساب ده.') }}</p>
            <div v-for="e in detail.ledger" :key="e.id" class="p-row">
              <span class="grow">
                <strong class="sm">{{ LEDGER[e.kind] || e.kind }}</strong>
                <span v-if="e.reference" class="caption t-3 mono ltr"> · {{ e.reference }}</span><br>
                <span class="caption t-3">{{ fmtDate(e.at, true) }}<template v-if="e.note"> · {{ e.note }}</template></span>
              </span>
              <span class="stack" style="gap:0;text-align:end">
                <span class="num" :class="Number(e.amount) > 0 ? 't-bad' : 't-ok'">{{ fmtSigned(e.amount) }}</span>
                <span class="caption t-3 num">{{ fmtMoney(e.balance_after, currency) }}</span>
              </span>
            </div>
          </div>
        </section>

        <section v-if="hasModule('purchasing')" class="panel">
          <div class="panel-head">
            <h2>{{ $t('طلبات الشراء') }}</h2>
            <UiButton v-if="can('purchase.request')" size="sm" icon="plus" :to="`/purchases/new?supplier=${detail.supplier.id}`">{{ $t('طلب جديد') }}</UiButton>
          </div>
          <div class="panel-body flush">
            <p v-if="!detail.orders.length" class="p-row caption t-3">{{ $t('لسه مابعتلوش طلبات.') }}</p>
            <router-link v-for="o in detail.orders" :key="o.id" :to="`/purchases/${o.id}`" class="p-row">
              <span class="grow">
                <strong class="sm mono ltr">{{ o.code }}</strong><br>
                <span class="caption t-3">{{ fmtDate(o.created_at) }}</span>
              </span>
              <UiBadge :tone="PO_TONE[o.status] || 'neutral'" dot>{{ PO_STATUS[o.status] || o.status }}</UiBadge>
              <span class="num">{{ fmtMoney(o.total, currency) }}</span>
            </router-link>
          </div>
        </section>

        <section v-if="detail.items.length" class="panel">
          <div class="panel-head"><h2>{{ $t('الأصناف اللي بناخدها منه') }}</h2><span class="caption t-3">{{ $t('{0} صنف', [detail.items.length]) }}</span></div>
          <div class="panel-body flush">
            <div v-for="it in detail.items" :key="it.id" class="p-row">
              <span class="grow">
                <strong class="sm">{{ it.product_name }}</strong>
                <UiBadge v-if="it.is_preferred" tone="success">{{ $t('المفضّل') }}</UiBadge><br>
                <span class="caption t-3 mono ltr">{{ it.supplier_sku || it.sku || '—' }}</span>
              </span>
              <span class="num">{{ fmtMoney(it.cost ?? it.last_cost ?? 0, currency) }}</span>
            </div>
          </div>
        </section>
      </div>
      <template v-if="detail && canManage" #footer>
        <UiButton variant="primary" icon="edit" @click="openForm(detail.supplier)">{{ $t('تعديل') }}</UiButton>
      </template>
    </UiDrawer>

    <UiModal :open="formOpen" :title="editing ? $t('تعديل المورد') : $t('مورد جديد')" @close="formOpen = false">
      <div class="stack">
        <div class="form-grid">
          <UiField :label="$t('الاسم')" required v-slot="x"><UiInput :id="x.id" v-model="form.name" /></UiField>
          <UiField :label="$t('التليفون')" :hint="$t('الرقم اللي طلب الشراء هيوصله على واتساب.')" v-slot="x"><UiInput :id="x.id" v-model="form.phone" type="tel" mono /></UiField>
          <UiField :label="$t('مسؤول التواصل')" v-slot="x"><UiInput :id="x.id" v-model="form.contact_name" /></UiField>
          <UiField :label="$t('الإيميل')" v-slot="x"><UiInput :id="x.id" v-model="form.email" type="email" /></UiField>
          <UiField :label="$t('الشروط')" v-slot="x"><UiSelect :id="x.id" v-model="form.terms" :options="termOptions" /></UiField>
          <UiField v-if="form.terms === 'credit'" :label="$t('مدة السداد (يوم)')" v-slot="x"><UiInput :id="x.id" v-model.number="form.credit_days" type="number" min="0" /></UiField>
          <UiField :label="$t('مدة التوريد (يوم)')" v-slot="x"><UiInput :id="x.id" v-model.number="form.lead_time_days" type="number" min="0" /></UiField>
          <UiField :label="$t('أقل طلب')" v-slot="x"><UiInput :id="x.id" v-model.number="form.min_order" type="number" min="0" inputmode="decimal" /></UiField>
          <UiField :label="$t('الحالة')" v-slot="x"><UiSelect :id="x.id" v-model="form.status" :options="statusOptions" /></UiField>
        </div>
        <UiField :label="$t('العنوان')" v-slot="x"><UiInput :id="x.id" v-model="form.address" /></UiField>
        <UiField :label="$t('ملاحظة')" v-slot="x"><UiTextarea :id="x.id" v-model="form.note" :rows="2" /></UiField>
      </div>
      <template #footer>
        <UiButton variant="primary" :loading="busy === 'save'" :disabled="form.name.trim().length < 2" @click="save">{{ $t('حفظ') }}</UiButton>
        <UiButton variant="ghost" @click="formOpen = false">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>

    <UiModal :open="repOpen" :title="$t('مندوب المورد')" @close="repOpen = false">
      <div class="form-grid">
        <UiField :label="$t('الاسم')" required v-slot="x"><UiInput :id="x.id" v-model="rep.name" /></UiField>
        <UiField :label="$t('التليفون')" v-slot="x"><UiInput :id="x.id" v-model="rep.phone" type="tel" mono /></UiField>
        <UiField :label="$t('الصفة')" v-slot="x"><UiInput :id="x.id" v-model="rep.title" :placeholder="$t('مندوب مبيعات')" /></UiField>
      </div>
      <UiSwitch v-model="rep.is_primary" :label="$t('ده المندوب الأساسي')" />
      <template #footer>
        <UiButton variant="primary" :loading="busy === 'rep'" :disabled="rep.name.trim().length < 2" @click="saveRep">{{ $t('إضافة') }}</UiButton>
        <UiButton variant="ghost" @click="repOpen = false">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>

    <UiModal :open="payOpen" :title="pay.mode === 'payment' ? $t('سداد لمورد') : $t('حركة على الحساب')" @close="payOpen = false">
      <div class="stack">
        <UiAlert v-if="pay.mode === 'payment'" tone="info">{{ $t('المستحق عليك دلوقتي {0}.', [fmtMoney(detail?.supplier?.balance || 0, currency)]) }}</UiAlert>
        <div class="form-grid">
          <UiField v-if="pay.mode !== 'payment'" :label="$t('نوع الحركة')" v-slot="x"><UiSelect :id="x.id" v-model="pay.kind" :options="entryOptions" /></UiField>
          <UiField :label="$t('المبلغ')" required :hint="pay.mode === 'payment' ? '' : $t('بالسالب لو بتقلل المستحق.')" v-slot="x"><UiInput :id="x.id" v-model.number="pay.amount" type="number" inputmode="decimal" /></UiField>
          <UiField v-if="pay.mode === 'payment'" :label="$t('طريقة الدفع')" v-slot="x"><UiSelect :id="x.id" v-model="pay.method" :options="methodOptions" /></UiField>
          <UiField :label="$t('رقم فاتورة المورد')" v-slot="x"><UiInput :id="x.id" v-model="pay.reference" mono /></UiField>
        </div>
        <UiField :label="$t('السبب')" :required="pay.mode !== 'payment'" v-slot="x"><UiInput :id="x.id" v-model="pay.note" /></UiField>
        <UiSwitch v-if="pay.mode === 'payment' && pay.method === 'cash' && shiftId" v-model="pay.fromDrawer" :label="$t('اخصمها من درج الكاشير')" />
      </div>
      <template #footer>
        <UiButton variant="primary" :loading="busy === 'pay'" :disabled="!payValid" @click="submitPay">{{ $t('تسجيل') }}</UiButton>
        <UiButton variant="ghost" @click="payOpen = false">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiAlert, UiBadge, UiButton, UiDrawer, UiEmpty, UiField, UiInput, UiModal, UiPagination, UiSelect, UiStat, UiSwitch, UiTable, UiTextarea, confirm, fmtDate, fmtMoney, fmtNum, fmtSigned, toast } from '../../ui';
import { api, errText, qs as query } from '../../api';
import { can, hasModule, me } from '../session';
import { useQueryState } from '../../shell/useQuery';
import { t } from '../../i18n';
import { PO_STATUS, PO_TONE } from '../purchases';

const TERMS: Record<string, string> = { cash: t('كاش'), credit: t('آجل') };
const LEDGER: Record<string, string> = { bill: t('فاتورة مورد'), payment: t('سداد'), return: t('مرتجع للمورد'), opening: t('رصيد افتتاحي'), adjustment: t('تسوية') };

const f = useQueryState({ q: '', owed: false });
const items = ref<any[]>([]); const total = ref(0); const owed = ref(0); const loading = ref(true); const busy = ref('');
const limit = 50; const offset = ref(0);
const detail = ref<any>(null); const formOpen = ref(false); const editing = ref<any>(null);
const repOpen = ref(false); const payOpen = ref(false); const shiftId = ref<string | null>(null);
const form = reactive<any>({ name: '', phone: '', contact_name: '', email: '', address: '', note: '', terms: 'cash', credit_days: 0, lead_time_days: 0, min_order: 0, status: 'active' });
const rep = reactive<any>({ name: '', phone: '', title: '', is_primary: false });
const pay = reactive<any>({ mode: 'payment', kind: 'adjustment', amount: 0, method: 'cash', reference: '', note: '', fromDrawer: true });

const currency = computed(() => me.value?.tenant.currency || 'EGP');
const canManage = computed(() => can('supplier.manage'));
const termOptions = computed(() => [{ value: 'cash', label: TERMS.cash }, { value: 'credit', label: TERMS.credit }]);
const statusOptions = computed(() => [{ value: 'active', label: t('شغّال') }, { value: 'inactive', label: t('موقوف') }]);
const methodOptions = computed(() => [{ value: 'cash', label: t('كاش') }, { value: 'transfer', label: t('تحويل') }, { value: 'cheque', label: t('شيك') }, { value: 'card', label: t('كارت') }, { value: 'wallet', label: t('محفظة') }]);
const entryOptions = computed(() => [{ value: 'adjustment', label: LEDGER.adjustment }, { value: 'opening', label: LEDGER.opening }, { value: 'return', label: LEDGER.return }]);
const payValid = computed(() => Number(pay.amount) !== 0 && (pay.mode === 'payment' ? Number(pay.amount) > 0 : pay.note.trim().length >= 2));
const columns = computed(() => [
  { key: 'name', label: t('المورد') },
  { key: 'phone', label: t('التليفون'), width: '150px' },
  { key: 'terms', label: t('الشروط'), width: '140px' },
  { key: 'balance', label: t('المستحق'), num: true, align: 'end' as const, width: '140px' },
  { key: 'status', label: t('الحالة'), width: '110px' },
]);

async function reload() {
  loading.value = true;
  try {
    const r = await api.get('/api/v1/suppliers' + query({ q: f.value.q, owed: f.value.owed || undefined, limit, offset: offset.value }));
    items.value = r.items; total.value = r.total; owed.value = r.owed;
  } catch (e) { toast.error(errText(e)); } finally { loading.value = false; }
}
function apply() { offset.value = 0; reload(); }
async function open(id: string) {
  try { detail.value = await api.get(`/api/v1/suppliers/${id}`); } catch (e) { toast.error(errText(e)); }
}
function openForm(s?: any) {
  editing.value = s || null;
  Object.assign(form, s
    ? { name: s.name, phone: s.phone || '', contact_name: s.contact_name || '', email: s.email || '', address: s.address || '', note: s.note || '', terms: s.terms, credit_days: s.credit_days, lead_time_days: s.lead_time_days, min_order: Number(s.min_order), status: s.status }
    : { name: '', phone: '', contact_name: '', email: '', address: '', note: '', terms: 'cash', credit_days: 0, lead_time_days: 0, min_order: 0, status: 'active' });
  formOpen.value = true;
}
async function save() {
  busy.value = 'save';
  const body = { ...form, phone: form.phone.trim() || null, email: form.email.trim() || null, contact_name: form.contact_name.trim() || null, address: form.address.trim() || null, note: form.note.trim() || null };
  try {
    if (editing.value) await api.patch(`/api/v1/suppliers/${editing.value.id}`, body);
    else await api.post('/api/v1/suppliers', body);
    formOpen.value = false; toast.success(t('اتحفظ'));
    if (editing.value) await open(editing.value.id);
    await reload();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function saveRep() {
  busy.value = 'rep';
  try {
    await api.post(`/api/v1/suppliers/${detail.value.supplier.id}/reps`, { name: rep.name.trim(), phone: rep.phone.trim() || null, title: rep.title.trim() || null, is_primary: rep.is_primary });
    repOpen.value = false; Object.assign(rep, { name: '', phone: '', title: '', is_primary: false });
    await open(detail.value.supplier.id);
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function removeRep(r: any) {
  if (!(await confirm({ title: t('حذف المندوب'), message: t('هيتشال من بيانات المورد.'), confirmLabel: t('احذف'), danger: true }))) return;
  try { await api.del(`/api/v1/suppliers/${detail.value.supplier.id}/reps/${r.id}`); await open(detail.value.supplier.id); }
  catch (e) { toast.error(errText(e)); }
}
async function openPay() {
  Object.assign(pay, { mode: 'payment', kind: 'adjustment', amount: 0, method: 'cash', reference: '', note: '', fromDrawer: true });
  payOpen.value = true;
  // the drawer is only offered when this person actually has one open
  try { const b = await api.get('/api/v1/pos/boot'); shiftId.value = b?.shift?.id || null; } catch { shiftId.value = null; }
}
function openEntry() {
  Object.assign(pay, { mode: 'entry', kind: 'adjustment', amount: 0, method: 'cash', reference: '', note: '', fromDrawer: false });
  payOpen.value = true;
}
async function submitPay() {
  busy.value = 'pay';
  const id = detail.value.supplier.id;
  try {
    if (pay.mode === 'payment') {
      await api.post(`/api/v1/suppliers/${id}/payments`, {
        amount: Number(pay.amount), method: pay.method, reference: pay.reference.trim() || null, note: pay.note.trim() || null,
        from_drawer: !!(pay.fromDrawer && pay.method === 'cash' && shiftId.value),
      });
    } else {
      await api.post(`/api/v1/suppliers/${id}/entries`, { kind: pay.kind, amount: Number(pay.amount), note: pay.note.trim(), reference: pay.reference.trim() || null });
    }
    payOpen.value = false; toast.success(t('اتسجل')); await open(id); await reload();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
reload();
</script>
