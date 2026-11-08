<template>
  <div class="stack lg">
    <PageHeader :title="$t('العملاء')" :description="$t('العملاء اللي الكاشير يعرفهم: مين اشترى إيه، وإيه اللي لسه عليه في دفتر الحساب.')">
      <template #actions>
        <UiButton v-if="can('customer.manage')" variant="primary" icon="plus" @click="openNew">{{ $t('عميل جديد') }}</UiButton>
        <UiButton v-if="can('customer.export')" icon="download" @click="exportCsv">{{ $t('تصدير') }}</UiButton>
      </template>
    </PageHeader>

    <div v-if="credit" class="grid auto-4">
      <UiStat :label="$t('مستحق على العملاء')" :value="fmtMoney(credit.owed, currency)" :tone="Number(credit.owed) > 0 ? 'warning' : 'neutral'" :hint="$t('اللي لسه مفتوح في دفاتر الحساب')" />
      <UiStat :label="$t('عدد المدينين')" :value="fmtNum(credit.debtors)" />
    </div>

    <section class="panel">
      <div class="panel-head wrap">
        <div class="hstack grow">
          <UiInput v-model="f.q" icon="search" class="grow" :placeholder="$t('اسم العميل أو تليفونه أو كوده')" @enter="search" />
          <UiSelect v-model="f.sort" :options="sortOptions" style="max-width:200px" />
        </div>
      </div>
      <UiTabs v-model="f.state" :tabs="stateTabs" />
      <div class="panel-body flush">
        <UiTable :columns="columns" :rows="items" :loading="loading" row-key="id" clickable @row-click="(r: any) => (selected = r.id)">
          <template #cell-name="{ row }">
            <span class="stack" style="gap:0">
              <strong>{{ row.name }}</strong>
              <span class="caption t-3 mono ltr" style="text-align:start">{{ row.phone || '—' }}</span>
            </span>
          </template>
          <template #cell-orders_count="{ row }">
            <span class="stack" style="gap:0">
              <span class="num">{{ $t('{0} فاتورة', [fmtNum(row.orders_count)]) }}</span>
              <span class="caption t-3 num">{{ fmtMoney(row.total_spent, currency) }}</span>
            </span>
          </template>
          <template #cell-last_order_at="{ row }"><span class="sm t-2">{{ row.last_order_at ? fmtRel(row.last_order_at) : $t('لسه') }}</span></template>
          <template #cell-balance="{ row }">
            <span v-if="!Number(row.balance)" class="caption t-3">{{ $t('مظبوط') }}</span>
            <span v-else class="num pm" :class="Number(row.balance) > 0 ? 't-bad' : 't-ok'">{{ fmtMoney(row.balance, currency) }}</span>
          </template>
          <template #cell-status="{ row }"><UiBadge :tone="row.status === 'blocked' ? 'danger' : 'success'">{{ row.status === 'blocked' ? $t('موقوف') : $t('نشط') }}</UiBadge></template>
          <template #empty><UiEmpty icon="users" :title="$t('مفيش عملاء')" :text="$t('ضيف عميل، أو الكاشير هيضيفه وقت البيع.')" /></template>
        </UiTable>
      </div>
      <div class="panel-foot">
        <span class="caption t-3">{{ $t('{0} عميل', [total]) }}</span>
        <UiPagination :offset="offset" :limit="limit" :count="items.length" :total="total" @change="(o: number) => { offset = o; reload(); }" />
      </div>
    </section>

    <CustomerDetail :customer-id="selected" @close="selected = null" @changed="reload" />

    <UiModal :open="createOpen" :title="$t('عميل جديد')" @close="createOpen = false">
      <form class="stack" @submit.prevent="create" novalidate>
        <div class="form-grid">
          <UiField :label="$t('الاسم')" required v-slot="x"><UiInput :id="x.id" v-model="form.name" autocomplete="off" /></UiField>
          <UiField :label="$t('التليفون')" :hint="$t('بيه الكاشير بيلاقيه، ومينفعش يتكرر لعميلين.')" v-slot="x"><UiInput :id="x.id" v-model="form.phone" mono inputmode="tel" /></UiField>
          <UiField :label="$t('البريد')" v-slot="x"><UiInput :id="x.id" v-model="form.email" mono type="email" /></UiField>
          <UiField :label="$t('العنوان')" v-slot="x"><UiInput :id="x.id" v-model="form.address" /></UiField>
          <UiField :label="$t('وسوم')" :hint="$t('افصل بينهم بفاصلة: جملة، مطعم، توصيل.')" v-slot="x"><UiInput :id="x.id" v-model="form.tags" /></UiField>
          <UiField v-if="showCredit" :label="$t('الحد الائتماني')" :hint="$t('أقصى مبلغ ياخده آجل. 0 يعني مفيش آجل خالص.')" v-slot="x"><UiInput :id="x.id" v-model="form.credit_limit" type="number" inputmode="decimal" /></UiField>
          <UiField :label="$t('الحالة')" v-slot="x"><UiSelect :id="x.id" v-model="form.status" :options="statusOptions" /></UiField>
        </div>
        <UiField :label="$t('ملاحظة')" v-slot="x"><UiTextarea :id="x.id" v-model="form.note" :rows="2" /></UiField>
        <UiAlert v-if="formErr" tone="danger">{{ formErr }}</UiAlert>
      </form>
      <template #footer>
        <UiButton variant="primary" :loading="busy" :disabled="!form.name.trim()" @click="create">{{ $t('إضافة العميل') }}</UiButton>
        <UiButton variant="ghost" @click="createOpen = false">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import CustomerDetail from '../components/CustomerDetail.vue';
import { UiButton, UiInput, UiSelect, UiTextarea, UiTable, UiTabs, UiBadge, UiStat, UiPagination, UiEmpty, UiModal, UiField, UiAlert, fmtMoney, fmtNum, fmtRel, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { me, can, hasModule } from '../session';
import { useQueryState } from '../../shell/useQuery';
import { t } from '../../i18n';

const f = useQueryState({ q: '', state: 'all', sort: 'name' });
const items = ref<any[]>([]); const total = ref(0); const credit = ref<any>(null); const loading = ref(true);
const limit = 50; const offset = ref(0);
// a contractor's page sends the owner here to collect a payment: /customers?open=<id> opens that customer
const selected = ref<string | null>(new URLSearchParams(location.search).get('open'));
const currency = computed(() => me.value?.tenant.currency || 'EGP');
const showCredit = computed(() => can('customer.credit') && hasModule('credit_accounts'));

const stateTabs = computed(() => [
  { key: 'all', label: t('الكل') },
  { key: 'debtors', label: t('عليهم فلوس'), count: credit.value?.debtors || undefined },
  { key: 'blocked', label: t('موقوفين') },
]);
const sortOptions = computed(() => [
  { value: 'name', label: t('بالاسم') },
  { value: 'recent', label: t('آخر شراء') },
  { value: 'spent', label: t('الأكتر شرا') },
  { value: 'balance', label: t('الأعلى مديونية') },
]);
const statusOptions = computed(() => [{ value: 'active', label: t('نشط') }, { value: 'blocked', label: t('موقوف') }]);
const columns = computed(() => [
  { key: 'name', label: t('العميل') },
  { key: 'orders_count', label: t('المشتريات'), width: '180px' },
  { key: 'last_order_at', label: t('آخر شراء'), width: '140px' },
  ...(credit.value ? [{ key: 'balance', label: t('الحساب'), num: true, align: 'end' as const, width: '150px' }] : []),
  { key: 'status', label: t('الحالة'), width: '110px' },
]);

async function reload() {
  loading.value = true;
  try {
    const r = await api.get('/api/v1/customers' + qs({ ...f.value, limit, offset: offset.value }));
    items.value = r.items; total.value = r.total; credit.value = r.credit || null;
  } catch (e) { toast.error(errText(e)); } finally { loading.value = false; }
}
function search() { offset.value = 0; reload(); }
let tm: any;
watch(() => [f.value.q, f.value.state, f.value.sort], () => { clearTimeout(tm); tm = setTimeout(search, 250); });
onMounted(reload);
function exportCsv() { window.location.href = '/api/v1/customers/export.csv'; }

// ---- new customer
const createOpen = ref(false); const busy = ref(false); const formErr = ref('');
const blank = () => ({ name: '', phone: '', email: '', address: '', note: '', tags: '', credit_limit: '' as string | number, status: 'active' });
const form = reactive(blank());
/** Tags are typed on one line and split on either comma. */
function parseTags(s: string) { return s.split(/[,،]/).map((x) => x.trim()).filter(Boolean); }
function openNew() { Object.assign(form, blank()); formErr.value = ''; createOpen.value = true; }
async function create() {
  if (!form.name.trim()) return;
  formErr.value = ''; busy.value = true;
  const body: any = {
    name: form.name.trim(), phone: form.phone.trim() || null, email: form.email.trim() || null,
    address: form.address.trim() || null, note: form.note.trim() || null, tags: parseTags(form.tags), status: form.status,
  };
  if (showCredit.value) body.credit_limit = Number(form.credit_limit) || 0;
  try {
    await api.post('/api/v1/customers', body);
    toast.success(t('تمت إضافة العميل'));
    createOpen.value = false; search();
  } catch (e) { formErr.value = errText(e); } finally { busy.value = false; }
}
</script>
