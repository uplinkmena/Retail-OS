<template>
  <div class="stack lg">
    <PageHeader :title="$t('الباقات والاشتراكات')" :description="$t('العميل بيدفع مرة، وبياخد جلسة جلسة. المتبقي بيتقرأ من دفتر مايتعدلش — مش من رقم حد كتبه.')">
      <template #actions>
        <UiButton v-if="canManage" variant="primary" icon="plus" @click="openPlan()">{{ $t('باقة جديدة') }}</UiButton>
        <UiButton v-if="canManage" icon="gift" @click="openSell()">{{ $t('بيع باقة لعميل') }}</UiButton>
      </template>
    </PageHeader>

    <section class="panel">
      <div class="panel-head"><h2>{{ $t('الباقات المعروضة') }}</h2><span class="caption t-3">{{ $t('{0} باقة', [plans.length]) }}</span></div>
      <div class="panel-body flush">
        <UiTable :columns="planColumns" :rows="plans" :loading="loading" row-key="id" clickable @row-click="(r: any) => openPlan(r)">
          <template #cell-name="{ row }">
            <span class="stack" style="gap:0"><strong class="sm">{{ row.name }}</strong><span class="caption t-3 mono ltr">{{ row.code }}</span></span>
          </template>
          <template #cell-what="{ row }"><span class="sm">{{ row.kind === 'sessions' ? $t('{0} جلسة', [row.sessions]) : fmtMoney(row.credit, currency) }}</span></template>
          <template #cell-price="{ row }"><span class="num">{{ fmtMoney(row.price, currency) }}</span></template>
          <template #cell-validity_days="{ row }"><span class="sm">{{ row.validity_days ? $t('{0} يوم', [row.validity_days]) : $t('مفتوحة') }}</span></template>
          <template #cell-sold="{ row }">
            <span class="stack" style="gap:0;text-align:end">
              <span class="num">{{ fmtNum(row.sold) }}</span>
              <span v-if="row.sold" class="caption t-3">{{ $t('منها {0} شغالة', [row.live]) }}</span>
            </span>
          </template>
          <template #cell-status="{ row }"><UiBadge :tone="row.status === 'active' ? 'success' : 'neutral'" dot>{{ row.status === 'active' ? $t('معروضة') : $t('موقوفة') }}</UiBadge></template>
          <template #empty><UiEmpty icon="star" :title="$t('مفيش باقات')" :text="$t('اعمل باقة زي «٨ جلسات قص» وحدد مدتها وسعرها.')" /></template>
        </UiTable>
      </div>
    </section>

    <section class="panel">
      <UiTabs v-model="f.status" :tabs="statusTabs" />
      <div class="panel-body row wrap">
        <UiInput v-model="f.q" icon="search" :placeholder="$t('اسم العميل أو رقم الباقة')" style="max-width:280px" @enter="apply" />
        <UiButton icon="search" @click="apply">{{ $t('بحث') }}</UiButton>
      </div>
      <div class="panel-body flush">
        <UiTable :columns="memColumns" :rows="items" :loading="busyList" row-key="id" clickable @row-click="(r: any) => open(r.id)">
          <template #cell-customer_name="{ row }">
            <span class="stack" style="gap:0"><strong class="sm">{{ row.customer_name }}</strong><span class="caption t-3 mono ltr">{{ row.code }}</span></span>
          </template>
          <template #cell-left="{ row }">
            <span class="num">{{ row.kind === 'sessions' ? $t('{0} من {1}', [row.sessions_left, row.sessions_total]) : fmtMoney(row.credit_left, currency) }}</span>
          </template>
          <template #cell-expires_on="{ row }"><span class="sm">{{ row.expires_on ? fmtDate(row.expires_on) : $t('مفتوحة') }}</span></template>
          <template #cell-status="{ row }"><UiBadge :tone="MEM_TONE[row.status]" dot>{{ MEM_STATUS[row.status] }}</UiBadge></template>
          <template #empty><UiEmpty icon="users" :title="$t('محدش اشترى باقة لسه')" :text="$t('بيع باقة من زرار فوق، أو من ملف العميل.')" /></template>
        </UiTable>
      </div>
      <div class="panel-foot">
        <span class="caption t-3">{{ $t('{0} باقة عند عملاء', [total]) }}</span>
        <UiPagination :offset="offset" :limit="limit" :count="items.length" :total="total" @change="(o: number) => { offset = o; reload(); }" />
      </div>
    </section>

    <UiDrawer :open="!!detail" :title="detail?.membership?.name || ''" :subtitle="detail?.membership?.customer_name || ''" width="620px" @close="detail = null">
      <div v-if="detail" class="stack lg">
        <div class="grid auto-3">
          <UiStat :label="$t('المتبقي')" :value="detail.membership.kind === 'sessions' ? fmtNum(detail.membership.sessions_left) : fmtMoney(detail.membership.credit_left, currency)" :tone="Number(detail.membership.sessions_left || detail.membership.credit_left) > 0 ? 'success' : 'neutral'" />
          <UiStat :label="$t('الأصل')" :value="detail.membership.kind === 'sessions' ? fmtNum(detail.membership.sessions_total) : fmtMoney(detail.membership.credit_total, currency)" />
          <UiStat :label="$t('السعر')" :value="fmtMoney(detail.membership.price, currency)" />
        </div>
        <dl class="kv">
          <dt>{{ $t('الكود') }}</dt><dd class="mono ltr">{{ detail.membership.code }}</dd>
          <dt>{{ $t('من') }}</dt><dd>{{ fmtDate(detail.membership.starts_on) }}</dd>
          <dt>{{ $t('لحد') }}</dt><dd>{{ detail.membership.expires_on ? fmtDate(detail.membership.expires_on) : $t('مفتوحة') }}</dd>
          <dt>{{ $t('على إيه') }}</dt><dd>{{ detail.services.length ? detail.services.map((s: any) => s.name).join('، ') : $t('أي خدمة') }}</dd>
        </dl>
        <section class="panel">
          <div class="panel-head">
            <h2>{{ $t('حركة الباقة') }}</h2>
            <UiButton v-if="canManage && detail.membership.status === 'active'" size="sm" icon="minus" @click="useOpen = true">{{ $t('اخصم جلسة') }}</UiButton>
          </div>
          <div class="panel-body flush">
            <div v-for="u in detail.uses" :key="u.id" class="p-row">
              <span class="grow">
                <strong class="sm">{{ USE_KIND[u.kind] || u.kind }}</strong>
                <span v-if="u.appointment_code" class="caption t-3 mono ltr"> · {{ u.appointment_code }}</span><br>
                <span class="caption t-3">{{ fmtDate(u.at, true) }}<template v-if="u.note"> · {{ u.note }}</template></span>
              </span>
              <span class="stack" style="gap:0;text-align:end">
                <span class="num">{{ detail.membership.kind === 'sessions' ? fmtSigned(u.sessions) : fmtSigned(u.amount) }}</span>
                <span class="caption t-3 num">{{ detail.membership.kind === 'sessions' ? u.sessions_left : fmtMoney(u.credit_left, currency) }}</span>
              </span>
            </div>
          </div>
        </section>
      </div>
      <template v-if="detail && canManage" #footer>
        <UiButton v-if="detail.membership.status === 'active'" icon="pause" @click="setStatus('paused')">{{ $t('إيقاف مؤقت') }}</UiButton>
        <UiButton v-else-if="detail.membership.status === 'paused'" variant="primary" icon="play" @click="setStatus('active')">{{ $t('تشغيل') }}</UiButton>
        <UiButton variant="danger" icon="ban" @click="setStatus('cancelled')">{{ $t('إلغاء الباقة') }}</UiButton>
      </template>
    </UiDrawer>

    <UiModal :open="planOpen" :title="editing ? $t('تعديل الباقة') : $t('باقة جديدة')" @close="planOpen = false">
      <div class="stack">
        <div class="form-grid">
          <UiField :label="$t('الكود')" required v-slot="x"><UiInput :id="x.id" v-model="plan.code" mono :disabled="!!editing" /></UiField>
          <UiField :label="$t('الاسم')" required v-slot="x"><UiInput :id="x.id" v-model="plan.name" :placeholder="$t('٨ جلسات قص')" /></UiField>
          <UiField :label="$t('النوع')" v-slot="x"><UiSelect :id="x.id" v-model="plan.kind" :options="kindOptions" /></UiField>
          <UiField v-if="plan.kind === 'sessions'" :label="$t('عدد الجلسات')" required v-slot="x"><UiInput :id="x.id" v-model.number="plan.sessions" type="number" min="1" /></UiField>
          <UiField v-else :label="$t('الرصيد')" required v-slot="x"><UiInput :id="x.id" v-model.number="plan.credit" type="number" min="1" /></UiField>
          <UiField :label="$t('السعر')" required v-slot="x"><UiInput :id="x.id" v-model.number="plan.price" type="number" min="0" /></UiField>
          <UiField :label="$t('صالحة كام يوم')" :hint="$t('سيبها فاضية يعني مفتوحة.')" v-slot="x"><UiInput :id="x.id" v-model="plan.validity_days" type="number" min="1" /></UiField>
          <UiField :label="$t('الحالة')" v-slot="x"><UiSelect :id="x.id" v-model="plan.status" :options="statusOptions" /></UiField>
        </div>
        <UiField :label="$t('على أنهي خدمات')" :hint="$t('سيبها فاضية يعني أي خدمة.')" v-slot="x">
          <div class="row wrap" :id="x.id">
            <button v-for="s in services" :key="s.id" type="button" class="chip" :class="{ on: plan.product_ids.includes(s.id) }" @click="toggle(plan.product_ids, s.id)">{{ s.name }}</button>
          </div>
        </UiField>
      </div>
      <template #footer>
        <UiButton variant="primary" :loading="busy === 'plan'" :disabled="!planValid" @click="savePlan">{{ $t('حفظ') }}</UiButton>
        <UiButton variant="ghost" @click="planOpen = false">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>

    <UiModal :open="sellOpen" :title="$t('بيع باقة')" @close="sellOpen = false">
      <div class="stack">
        <UiAlert tone="info">{{ $t('الفلوس بتتحصّل من الكاشير زي أي حاجة. هنا بنسجّل إن العميل معاه الباقة دي.') }}</UiAlert>
        <UiField :label="$t('الباقة')" required v-slot="x"><UiSelect :id="x.id" v-model="sell.plan_id" :options="planOptions" /></UiField>
        <UiField :label="$t('العميل')" v-slot="x"><UiInput :id="x.id" v-model="customerQ" icon="search" :placeholder="$t('ابحث بالاسم أو الرقم')" @enter="findCustomers" /></UiField>
        <div v-if="customerHits.length" class="row wrap">
          <button v-for="c in customerHits" :key="c.id" type="button" class="chip" :class="{ on: sell.customer_id === c.id }" @click="sell.customer_id = c.id; sell.customer_name = c.name">{{ c.name }} · {{ c.phone }}</button>
        </div>
        <p v-if="sell.customer_name" class="caption t-3">{{ $t('للعميل: {0}', [sell.customer_name]) }}</p>
        <UiField :label="$t('ملاحظة')" v-slot="x"><UiInput :id="x.id" v-model="sell.note" /></UiField>
      </div>
      <template #footer>
        <UiButton variant="primary" :loading="busy === 'sell'" :disabled="!sell.plan_id || !sell.customer_id" @click="submitSell">{{ $t('تسجيل') }}</UiButton>
        <UiButton variant="ghost" @click="sellOpen = false">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>

    <UiModal :open="useOpen" :title="$t('خصم من الباقة')" @close="useOpen = false">
      <div class="stack">
        <UiField :label="$t('العملية')" v-slot="x">
          <UiSelect :id="x.id" v-model="useForm.kind" :options="[{ value: 'use', label: $t('اخصم من الباقة') }, { value: 'refund', label: $t('رجّع للباقة') }]" />
        </UiField>
        <UiField v-if="detail?.membership.kind === 'sessions'" :label="$t('عدد الجلسات')" v-slot="x">
          <UiInput :id="x.id" v-model.number="useForm.sessions" type="number" min="1" />
        </UiField>
        <UiField v-else :label="$t('المبلغ')" v-slot="x"><UiInput :id="x.id" v-model.number="useForm.amount" type="number" min="0" /></UiField>
        <UiField :label="$t('السبب')" required v-slot="x"><UiInput :id="x.id" v-model="useForm.note" :placeholder="$t('جلسة من غير حجز')" /></UiField>
      </div>
      <template #footer>
        <UiButton variant="primary" :loading="busy === 'use'" :disabled="useForm.note.trim().length < 2" @click="submitUse">{{ $t('تسجيل') }}</UiButton>
        <UiButton variant="ghost" @click="useOpen = false">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiAlert, UiBadge, UiButton, UiDrawer, UiEmpty, UiField, UiInput, UiModal, UiPagination, UiSelect, UiStat, UiTable, UiTabs, fmtDate, fmtMoney, fmtNum, fmtSigned, toast } from '../../ui';
import { api, errText, qs as query } from '../../api';
import { can, me } from '../session';
import { useQueryState } from '../../shell/useQuery';
import { t } from '../../i18n';

const MEM_STATUS: Record<string, string> = { active: t('شغالة'), paused: t('موقوفة'), expired: t('انتهت'), used_up: t('خلصت'), cancelled: t('اتلغت') };
const MEM_TONE: Record<string, any> = { active: 'success', paused: 'neutral', expired: 'warning', used_up: 'neutral', cancelled: 'danger' };
const USE_KIND: Record<string, string> = { open: t('فتح الباقة'), use: t('استخدام'), refund: t('إرجاع'), adjust: t('تسوية'), expire: t('انتهت') };

const f = useQueryState({ status: 'active', q: '' });
const plans = ref<any[]>([]); const services = ref<any[]>([]); const items = ref<any[]>([]); const total = ref(0);
const loading = ref(true); const busyList = ref(false); const busy = ref('');
const limit = 50; const offset = ref(0);
const detail = ref<any>(null); const planOpen = ref(false); const sellOpen = ref(false); const useOpen = ref(false); const editing = ref<any>(null);
const customerQ = ref(''); const customerHits = ref<any[]>([]);
const plan = reactive<any>({ code: '', name: '', kind: 'sessions', sessions: 8, credit: 500, price: 0, validity_days: '', status: 'active', product_ids: [] as string[] });
const sell = reactive<any>({ plan_id: '', customer_id: '', customer_name: '', note: '' });
const useForm = reactive<any>({ kind: 'use', sessions: 1, amount: 0, note: '' });

const currency = computed(() => me.value?.tenant.currency || 'EGP');
const canManage = computed(() => can('membership.manage'));
const kindOptions = computed(() => [{ value: 'sessions', label: t('بالجلسات') }, { value: 'credit', label: t('برصيد') }]);
const statusOptions = computed(() => [{ value: 'active', label: t('معروضة') }, { value: 'paused', label: t('موقوفة') }]);
const statusTabs = computed(() => [{ key: 'active', label: MEM_STATUS.active }, { key: 'used_up', label: MEM_STATUS.used_up }, { key: 'expired', label: MEM_STATUS.expired }, { key: '', label: t('الكل') }]);
const planOptions = computed(() => plans.value.filter((p) => p.status === 'active').map((p) => ({ value: p.id, label: `${p.name} · ${fmtMoney(p.price, currency.value)}` })));
const planValid = computed(() => plan.code.trim().length >= 2 && plan.name.trim().length >= 2 && (plan.kind === 'sessions' ? Number(plan.sessions) > 0 : Number(plan.credit) > 0));
const planColumns = computed(() => [
  { key: 'name', label: t('الباقة') },
  { key: 'what', label: t('بتدي إيه'), width: '140px' },
  { key: 'price', label: t('السعر'), num: true, align: 'end' as const, width: '120px' },
  { key: 'validity_days', label: t('المدة'), width: '110px' },
  { key: 'sold', label: t('اتباعت'), width: '150px' },
  { key: 'status', label: t('الحالة'), width: '110px' },
]);
const memColumns = computed(() => [
  { key: 'customer_name', label: t('العميل') },
  { key: 'name', label: t('الباقة') },
  { key: 'left', label: t('المتبقي'), num: true, align: 'end' as const, width: '150px' },
  { key: 'expires_on', label: t('لحد'), width: '120px' },
  { key: 'status', label: t('الحالة'), width: '110px' },
]);

const toggle = (arr: string[], v: string) => { const i = arr.indexOf(v); if (i < 0) arr.push(v); else arr.splice(i, 1); };
async function loadPlans() {
  loading.value = true;
  try { const r = await api.get('/api/v1/membership-plans'); plans.value = r.items; services.value = r.services; }
  catch (e) { toast.error(errText(e)); } finally { loading.value = false; }
}
async function reload() {
  busyList.value = true;
  try { const r = await api.get('/api/v1/memberships' + query({ status: f.value.status, q: f.value.q, limit, offset: offset.value })); items.value = r.items; total.value = r.total; }
  catch (e) { toast.error(errText(e)); } finally { busyList.value = false; }
}
function apply() { offset.value = 0; reload(); }
function openPlan(p?: any) {
  editing.value = p || null;
  Object.assign(plan, p
    ? { code: p.code, name: p.name, kind: p.kind, sessions: p.sessions ?? 8, credit: Number(p.credit ?? 500), price: Number(p.price), validity_days: p.validity_days ?? '', status: p.status, product_ids: [...(p.product_ids || [])] }
    : { code: '', name: '', kind: 'sessions', sessions: 8, credit: 500, price: 0, validity_days: '', status: 'active', product_ids: [] });
  planOpen.value = true;
}
async function savePlan() {
  busy.value = 'plan';
  const body = {
    code: plan.code.trim(), name: plan.name.trim(), kind: plan.kind,
    sessions: plan.kind === 'sessions' ? Number(plan.sessions) : null,
    credit: plan.kind === 'credit' ? Number(plan.credit) : null,
    price: Number(plan.price) || 0, validity_days: String(plan.validity_days).trim() === '' ? null : Number(plan.validity_days),
    product_ids: plan.product_ids, branch_ids: [], note: null, status: plan.status,
  };
  try {
    if (editing.value) await api.patch(`/api/v1/membership-plans/${editing.value.id}`, body);
    else await api.post('/api/v1/membership-plans', body);
    planOpen.value = false; toast.success(t('اتحفظت')); await loadPlans();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
function openSell() { Object.assign(sell, { plan_id: plans.value.find((p) => p.status === 'active')?.id || '', customer_id: '', customer_name: '', note: '' }); customerHits.value = []; customerQ.value = ''; sellOpen.value = true; }
async function findCustomers() {
  if (!customerQ.value.trim()) return;
  try { customerHits.value = (await api.get('/api/v1/customers/search' + query({ q: customerQ.value.trim() }))).items; }
  catch (e) { toast.error(errText(e)); }
}
async function submitSell() {
  busy.value = 'sell';
  try {
    const r = await api.post('/api/v1/memberships', { plan_id: sell.plan_id, customer_id: sell.customer_id, note: sell.note.trim() || null });
    sellOpen.value = false; toast.success(t('الباقة {0} اتسجلت', [r.membership.code])); await reload(); await loadPlans();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function open(id: string) {
  try { detail.value = await api.get(`/api/v1/memberships/${id}`); } catch (e) { toast.error(errText(e)); }
}
async function submitUse() {
  busy.value = 'use';
  try {
    detail.value = await api.post(`/api/v1/memberships/${detail.value.membership.id}/use`, {
      sessions: detail.value.membership.kind === 'sessions' ? Number(useForm.sessions) : 0,
      amount: detail.value.membership.kind === 'credit' ? Number(useForm.amount) : 0,
      kind: useForm.kind, note: useForm.note.trim(),
    });
    useOpen.value = false; Object.assign(useForm, { kind: 'use', sessions: 1, amount: 0, note: '' }); await reload();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function setStatus(status: string) {
  try { detail.value = await api.post(`/api/v1/memberships/${detail.value.membership.id}/status`, { status }); await reload(); }
  catch (e) { toast.error(errText(e)); }
}
watch(() => f.value.status, () => { offset.value = 0; reload(); });
loadPlans(); reload();
</script>
