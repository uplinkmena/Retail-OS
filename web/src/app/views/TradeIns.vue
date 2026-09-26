<template>
  <div class="stack lg">
    <PageHeader :title="$t('شراء المستعمل')" :description="$t('التقييم رأي لحد ما العميل يوافق. أول ما يوافق، الجهاز بيدخل المخزن برقمه والفلوس بتطلع من الدرج أو تتحط رصيد على حسابه.')">
      <template #actions>
        <UiButton v-if="canManage" variant="primary" icon="plus" @click="openNew">{{ $t('تقييم جهاز') }}</UiButton>
      </template>
    </PageHeader>

    <section class="panel">
      <UiTabs v-model="f.status" :tabs="tabs" />
      <div class="panel-body row wrap">
        <UiInput v-model="f.q" icon="search" :placeholder="$t('الجهاز أو الـIMEI أو العميل')" style="max-width:300px" @enter="apply" />
        <UiButton icon="search" @click="apply">{{ $t('بحث') }}</UiButton>
      </div>
      <div class="panel-body flush">
        <UiTable :columns="columns" :rows="items" :loading="loading" row-key="id" clickable @row-click="(r: any) => open(r.id)">
          <template #cell-device="{ row }">
            <span class="stack" style="gap:0">
              <strong class="sm">{{ row.device }}</strong>
              <span class="caption t-3"><span class="mono ltr">{{ row.code }}</span><template v-if="row.imei"> · <span class="mono ltr">{{ row.imei }}</span></template></span>
            </span>
          </template>
          <template #cell-customer_label="{ row }"><span class="sm">{{ row.customer_label }}</span></template>
          <template #cell-grade="{ row }"><UiBadge tone="neutral">{{ GRADE[row.grade] }}</UiBadge></template>
          <template #cell-offered="{ row }"><span class="num">{{ fmtMoney(row.offered, currency) }}</span></template>
          <template #cell-status="{ row }"><UiBadge :tone="TONE[row.status]" dot>{{ TRADE_STATUS[row.status] }}</UiBadge></template>
          <template #empty><UiEmpty icon="package" :title="$t('مفيش أجهزة مستعملة')" :text="$t('افحص الجهاز، حدد حالته وسعره، وسيب العميل يقرر.')" /></template>
        </UiTable>
      </div>
      <div class="panel-foot">
        <span class="caption t-3">{{ $t('{0} جهاز', [total]) }}</span>
        <UiPagination :offset="offset" :limit="limit" :count="items.length" :total="total" @change="(o: number) => { offset = o; reload(); }" />
      </div>
    </section>

    <UiDrawer :open="!!detail" :title="detail?.trade_in?.device || ''" :subtitle="detail?.trade_in?.code || ''" width="600px" @close="detail = null">
      <div v-if="detail" class="stack lg">
        <div class="row">
          <UiBadge :tone="TONE[detail.trade_in.status]" dot>{{ TRADE_STATUS[detail.trade_in.status] }}</UiBadge>
          <UiBadge tone="neutral">{{ GRADE[detail.trade_in.grade] }}</UiBadge>
        </div>
        <dl class="kv">
          <dt>{{ $t('السعر المعروض') }}</dt><dd class="num">{{ fmtMoney(detail.trade_in.offered, currency) }}</dd>
          <dt>{{ $t('الـIMEI') }}</dt><dd class="mono ltr">{{ detail.trade_in.imei || '—' }}</dd>
          <dt>{{ $t('العميل') }}</dt><dd>{{ detail.trade_in.customer_name || detail.trade_in.customer_label }}</dd>
          <dt>{{ $t('التليفون') }}</dt><dd class="mono ltr">{{ detail.trade_in.phone || '—' }}</dd>
          <template v-if="detail.trade_in.received_at">
            <dt>{{ $t('استلمناه') }}</dt><dd>{{ fmtDate(detail.trade_in.received_at, true) }}</dd>
            <dt>{{ $t('اتدفع') }}</dt><dd>{{ detail.trade_in.payout === 'cash' ? $t('كاش من الدرج') : $t('رصيد على حسابه') }}</dd>
            <dt>{{ $t('دخل كـ') }}</dt><dd>{{ detail.trade_in.item_label || '—' }}</dd>
          </template>
          <template v-if="detail.trade_in.note"><dt>{{ $t('ملاحظة') }}</dt><dd>{{ detail.trade_in.note }}</dd></template>
        </dl>
        <section v-if="checkList.length" class="panel">
          <div class="panel-head"><h2>{{ $t('الفحص') }}</h2></div>
          <div class="panel-body flush">
            <div v-for="[k, v] in checkList" :key="k" class="p-row">
              <span class="grow sm">{{ CHECKS[k] || k }}</span>
              <span class="sm" :class="v === true ? 't-ok' : v === false ? 't-bad' : ''">{{ v === true ? $t('سليم') : v === false ? $t('فيه مشكلة') : v }}</span>
            </div>
          </div>
        </section>
      </div>
      <template v-if="detail && canManage" #footer>
        <template v-if="detail.trade_in.status === 'quoted'">
          <UiButton variant="primary" icon="check" @click="answer(true)">{{ $t('العميل وافق') }}</UiButton>
          <UiButton variant="danger" icon="ban" @click="answer(false)">{{ $t('العميل رفض') }}</UiButton>
        </template>
        <UiButton v-else-if="detail.trade_in.status === 'accepted'" variant="primary" icon="package" @click="openReceive">{{ $t('استلام ودفع') }}</UiButton>
      </template>
    </UiDrawer>

    <UiModal :open="formOpen" :title="$t('تقييم جهاز مستعمل')" width="640px" @close="formOpen = false">
      <div class="stack">
        <div class="form-grid">
          <UiField v-if="branches.length > 1" :label="$t('الفرع')" v-slot="x"><UiSelect :id="x.id" v-model="form.branch_id" :options="branchOptions" /></UiField>
          <UiField :label="$t('الجهاز')" required v-slot="x"><UiInput :id="x.id" v-model="form.device" :placeholder="$t('iPhone 12 128 جيجا')" /></UiField>
          <UiField :label="$t('الـIMEI')" v-slot="x"><UiInput :id="x.id" v-model="form.imei" mono /></UiField>
          <UiField :label="$t('الحالة')" v-slot="x"><UiSelect :id="x.id" v-model="form.grade" :options="gradeOptions" /></UiField>
          <UiField :label="$t('السعر المعروض')" required v-slot="x"><UiInput :id="x.id" v-model.number="form.offered" type="number" min="0" inputmode="decimal" /></UiField>
          <UiField :label="$t('اسم العميل')" required v-slot="x"><UiInput :id="x.id" v-model="form.customer_label" /></UiField>
          <UiField :label="$t('التليفون')" v-slot="x"><UiInput :id="x.id" v-model="form.phone" type="tel" mono /></UiField>
        </div>
        <UiField :label="$t('اربطه بحساب عميل')" :hint="$t('لازم لو الدفع هيبقى رصيد على حسابه بدل الكاش.')" v-slot="x">
          <UiInput :id="x.id" v-model="customerQ" icon="search" :placeholder="$t('ابحث بالاسم أو الرقم')" @enter="findCustomers" />
        </UiField>
        <div v-if="customerHits.length" class="row wrap">
          <button v-for="cu in customerHits" :key="cu.id" type="button" class="chip" :class="{ on: form.customer_id === cu.id }"
                  @click="form.customer_id = cu.id; form.customer_label = cu.name; form.phone = cu.phone || form.phone">{{ cu.name }} · {{ cu.phone }}</button>
        </div>
        <UiField :label="$t('الفحص')" v-slot="x">
          <div class="row wrap" :id="x.id">
            <button v-for="(label, k) in CHECKS" :key="k" type="button" class="chip" :class="{ on: form.checks[k] }" @click="form.checks[k] = !form.checks[k]">{{ label }}</button>
          </div>
        </UiField>
        <UiField :label="$t('ملاحظة')" v-slot="x"><UiInput :id="x.id" v-model="form.note" /></UiField>
      </div>
      <template #footer>
        <UiButton variant="primary" :loading="busy === 'save'" :disabled="form.device.trim().length < 2 || form.customer_label.trim().length < 2" @click="save">{{ $t('تسجيل التقييم') }}</UiButton>
        <UiButton variant="ghost" @click="formOpen = false">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>

    <UiModal :open="receiveOpen" :title="$t('استلام الجهاز')" @close="receiveOpen = false">
      <div class="stack">
        <UiAlert tone="info">{{ $t('الجهاز هيدخل المخزن كصنف مستعمل بسعر تكلفة {0}، والفلوس هتطلع بالطريقة اللي تختارها.', [fmtMoney(detail?.trade_in?.offered || 0, currency)]) }}</UiAlert>
        <div class="stack sm-gap">
          <span class="label">{{ $t('يدخل كأنهي صنف') }}</span>
          <ItemPicker :placeholder="$t('ابحث بالاسم أو امسح الباركود')" @pick="(i: any) => { receive.variant_id = i.variant_id; receive.name = i.variant_name ? `${i.name} — ${i.variant_name}` : i.name; }" />
          <p v-if="receive.name" class="caption t-3">{{ receive.name }}</p>
        </div>
        <div class="form-grid">
          <UiField :label="$t('المخزن')" required v-slot="x"><UiSelect :id="x.id" v-model="receive.warehouse_id" :options="whOptions" /></UiField>
          <UiField :label="$t('الدفع')" :hint="detail?.trade_in?.customer_id ? '' : $t('مفيش حساب عميل على التقييم ده، فالدفع كاش.')" v-slot="x">
            <UiSelect :id="x.id" v-model="receive.payout" :options="payoutOptions" />
          </UiField>
        </div>
      </div>
      <template #footer>
        <UiButton variant="primary" :loading="busy === 'receive'" :disabled="!receive.variant_id || !receive.warehouse_id" @click="submitReceive">{{ $t('استلام ودفع') }}</UiButton>
        <UiButton variant="ghost" @click="receiveOpen = false">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import ItemPicker from '../components/ItemPicker.vue';
import { UiAlert, UiBadge, UiButton, UiDrawer, UiEmpty, UiField, UiInput, UiModal, UiPagination, UiSelect, UiTable, UiTabs, fmtDate, fmtMoney, toast } from '../../ui';
import { api, errText, qs as query } from '../../api';
import { can, me } from '../session';
import { useQueryState } from '../../shell/useQuery';
import { t } from '../../i18n';
import { GRADE, TRADE_STATUS } from '../services';

const TONE: Record<string, any> = { quoted: 'info', accepted: 'warning', rejected: 'neutral', received: 'success', cancelled: 'neutral' };
const CHECKS: Record<string, string> = {
  screen: t('الشاشة'), battery: t('البطارية'), camera: t('الكاميرا'), buttons: t('الأزرار'),
  charging: t('الشحن'), face_id: t('البصمة / الوش'), water: t('من غير مياه'), box: t('العلبة والشاحن'),
};

const f = useQueryState({ status: '', q: '' });
const items = ref<any[]>([]); const total = ref(0); const loading = ref(true); const busy = ref('');
const limit = 50; const offset = ref(0);
const detail = ref<any>(null); const formOpen = ref(false); const receiveOpen = ref(false);
const branches = ref<any[]>([]); const warehouses = ref<any[]>([]);
const form = reactive<any>({ branch_id: '', device: '', imei: '', grade: 'good', offered: 0, customer_id: '', customer_label: '', phone: '', note: '', checks: {} as Record<string, boolean> });
const customerQ = ref(''); const customerHits = ref<any[]>([]);
const receive = reactive<any>({ variant_id: '', name: '', warehouse_id: '', payout: 'cash' });

const currency = computed(() => me.value?.tenant.currency || 'EGP');
const canManage = computed(() => can('trade_in.manage'));
const branchOptions = computed(() => branches.value.map((b: any) => ({ value: b.id, label: b.name })));
const whOptions = computed(() => warehouses.value.map((w: any) => ({ value: w.id, label: w.name })));
const gradeOptions = computed(() => Object.entries(GRADE).map(([value, label]) => ({ value, label })));
const payoutOptions = computed(() => [
  { value: 'cash', label: t('كاش من الدرج') },
  // credit has to land on a real account, so it is only offered when the quote was tied to one
  ...(detail.value?.trade_in?.customer_id ? [{ value: 'credit', label: t('رصيد على حساب العميل') }] : []),
]);
const tabs = computed(() => [{ key: '', label: t('الكل') }, { key: 'quoted', label: TRADE_STATUS.quoted }, { key: 'accepted', label: TRADE_STATUS.accepted }, { key: 'received', label: TRADE_STATUS.received }]);
const checkList = computed(() => Object.entries(detail.value?.trade_in?.checks || {}));
const columns = computed(() => [
  { key: 'device', label: t('الجهاز') },
  { key: 'customer_label', label: t('العميل'), width: '170px' },
  { key: 'grade', label: t('الحالة'), width: '110px' },
  { key: 'offered', label: t('السعر'), num: true, align: 'end' as const, width: '120px' },
  { key: 'status', label: t('الموقف'), width: '130px' },
]);

async function reload() {
  loading.value = true;
  try { const r = await api.get('/api/v1/trade-ins' + query({ status: f.value.status, q: f.value.q, limit, offset: offset.value })); items.value = r.items; total.value = r.total; }
  catch (e) { toast.error(errText(e)); } finally { loading.value = false; }
}
function apply() { offset.value = 0; reload(); }
function openNew() {
  customerQ.value = ''; customerHits.value = [];
  Object.assign(form, { branch_id: branches.value[0]?.id || '', device: '', imei: '', grade: 'good', offered: 0, customer_id: '', customer_label: '', phone: '', note: '', checks: {} });
  formOpen.value = true;
}
async function save() {
  busy.value = 'save';
  try {
    await api.post('/api/v1/trade-ins', {
      branch_id: form.branch_id, device: form.device.trim(), imei: form.imei.trim() || null, customer_id: form.customer_id || null,
      grade: form.grade, offered: Number(form.offered) || 0, customer_label: form.customer_label.trim(),
      phone: form.phone.trim() || null, checks: form.checks, note: form.note.trim() || null,
    });
    formOpen.value = false; toast.success(t('التقييم اتسجل')); await reload();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function findCustomers() {
  if (!customerQ.value.trim()) return;
  try { customerHits.value = (await api.get('/api/v1/customers/search' + query({ q: customerQ.value.trim() }))).items; }
  catch (e) { toast.error(errText(e)); }
}
async function open(id: string) {
  try { detail.value = await api.get(`/api/v1/trade-ins/${id}`); } catch (e) { toast.error(errText(e)); }
}
async function answer(accepted: boolean) {
  try { detail.value = await api.post(`/api/v1/trade-ins/${detail.value.trade_in.id}/answer`, { accepted }); await reload(); }
  catch (e) { toast.error(errText(e)); }
}
function openReceive() { Object.assign(receive, { variant_id: '', name: '', warehouse_id: warehouses.value[0]?.id || '', payout: 'cash' }); receiveOpen.value = true; }
async function submitReceive() {
  busy.value = 'receive';
  try {
    detail.value = await api.post(`/api/v1/trade-ins/${detail.value.trade_in.id}/receive`, {
      variant_id: receive.variant_id, warehouse_id: receive.warehouse_id, payout: receive.payout,
    });
    receiveOpen.value = false; toast.success(t('الجهاز دخل المخزن')); await reload();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function boot() {
  try { const b = await api.get('/api/v1/branches'); branches.value = b.branches || []; } catch { branches.value = []; }
  try { const m = await api.get('/api/v1/inventory/meta'); warehouses.value = m.warehouses || []; } catch { warehouses.value = []; }
  await reload();
}
watch(() => f.value.status, () => { offset.value = 0; reload(); });
boot();
</script>
