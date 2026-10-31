<template>
  <div class="stack lg">
    <PageHeader :title="$t('المواعيد')" :description="$t('الأوقات المتاحة بتتحسب من مواعيد العمل والإجازات واللي محجوز فعلًا — مفيش ميعاد بيتباع مرتين.')">
      <template #actions>
        <UiButton v-if="canManage" variant="primary" icon="plus" @click="openBook()">{{ $t('حجز جديد') }}</UiButton>
        <UiButton icon="clock" @click="hoursOpen = true">{{ $t('مواعيد العمل') }}</UiButton>
        <UiButton to="/today" variant="outline" icon="home">{{ $t('اليوم') }}</UiButton>
      </template>
    </PageHeader>

    <section class="panel">
      <div class="panel-body row wrap">
        <UiSelect v-if="branches.length > 1" v-model="f.branch_id" :options="branchFilter" :aria-label="$t('الفرع')" style="max-width:190px" />
        <UiInput v-model="f.from" type="date" :aria-label="$t('من تاريخ')" style="max-width:165px" />
        <UiInput v-model="f.to" type="date" :aria-label="$t('إلى تاريخ')" style="max-width:165px" />
        <UiSelect v-model="f.staff_id" :options="staffFilter" :aria-label="$t('الموظف')" style="max-width:190px" />
        <UiSelect v-model="f.status" :options="statusFilter" :aria-label="$t('الحالة')" style="max-width:170px" />
        <UiInput v-model="f.q" icon="search" :placeholder="$t('الاسم أو الرقم')" :aria-label="$t('الاسم أو الرقم')" style="max-width:200px" @enter="apply" />
        <UiButton icon="search" @click="apply">{{ $t('بحث') }}</UiButton>
      </div>
      <div class="panel-body flush">
        <UiTable :columns="columns" :rows="items" :loading="loading" row-key="id" clickable @row-click="(r: any) => open(r.id)">
          <template #cell-starts_at="{ row }">
            <span class="stack" style="gap:0">
              <strong class="num" style="text-align:start">{{ fmtTime(row.starts_at) }}</strong>
              <span class="caption t-3">{{ fmtDate(row.starts_at) }}</span>
            </span>
          </template>
          <template #cell-customer_label="{ row }">
            <span class="stack" style="gap:0">
              <strong class="sm">{{ row.customer_label }}</strong>
              <span class="caption t-3">{{ row.services }}</span>
            </span>
          </template>
          <template #cell-staff_name="{ row }"><span class="sm">{{ row.staff_name || '—' }}</span></template>
          <template #cell-duration_minutes="{ row }"><span class="num">{{ row.duration_minutes }} {{ $t('د') }}</span></template>
          <template #cell-total="{ row }"><span class="num">{{ fmtMoney(row.total, currency) }}</span></template>
          <template #cell-status="{ row }"><UiBadge :tone="APPT_TONE[row.status]" dot>{{ APPT_STATUS[row.status] }}</UiBadge></template>
          <template #empty><UiEmpty icon="calendar" :title="$t('مفيش مواعيد')" :text="$t('اختار الخدمة والوقت، والنظام هيوريك الأوقات الفاضية بس.')" /></template>
        </UiTable>
      </div>
      <div class="panel-foot">
        <span class="caption t-3">{{ $t('{0} ميعاد', [total]) }}</span>
        <UiPagination :offset="offset" :limit="limit" :count="items.length" :total="total" @change="(o: number) => { offset = o; reload(); }" />
      </div>
    </section>

    <!-- one booking, and everything that can be done to it -->
    <UiDrawer :open="!!detail" :title="detail?.appointment?.code || ''" :subtitle="detail?.appointment?.customer_label || ''" width="680px" @close="detail = null">
      <div v-if="detail" class="stack lg">
        <div class="row">
          <UiBadge :tone="APPT_TONE[detail.appointment.status]" dot>{{ APPT_STATUS[detail.appointment.status] }}</UiBadge>
          <span class="caption t-3">{{ fmtDate(detail.appointment.starts_at, true) }} · {{ detail.appointment.duration_minutes }} {{ $t('دقيقة') }}</span>
        </div>
        <dl class="kv">
          <dt>{{ $t('مع') }}</dt><dd>{{ detail.appointment.staff_name || $t('أي حد') }}</dd>
          <dt>{{ $t('الفرع') }}</dt><dd>{{ detail.appointment.branch_name }}</dd>
          <dt>{{ $t('التليفون') }}</dt><dd class="mono ltr">{{ detail.appointment.phone || '—' }}</dd>
          <dt>{{ $t('الإجمالي') }}</dt><dd class="num">{{ fmtMoney(detail.appointment.total, currency) }}</dd>
          <template v-if="Number(detail.appointment.deposit_paid) > 0"><dt>{{ $t('العربون المدفوع') }}</dt><dd class="num t-ok">{{ fmtMoney(detail.appointment.deposit_paid, currency) }}</dd></template>
          <template v-if="detail.appointment.sale_code"><dt>{{ $t('الفاتورة') }}</dt><dd class="mono ltr">{{ detail.appointment.sale_code }}</dd></template>
          <template v-if="detail.appointment.note"><dt>{{ $t('ملاحظة') }}</dt><dd>{{ detail.appointment.note }}</dd></template>
        </dl>

        <section class="panel">
          <div class="panel-head"><h2>{{ $t('الخدمات') }}</h2></div>
          <div class="panel-body flush">
            <div v-for="l in detail.lines" :key="l.id" class="p-row">
              <span class="grow"><strong class="sm">{{ l.name }}</strong><br><span class="caption t-3">{{ l.duration_minutes }} {{ $t('دقيقة') }}</span></span>
              <span class="num">{{ fmtMoney(l.price, currency) }}</span>
            </div>
          </div>
        </section>

        <section v-if="detail.events.length" class="panel">
          <div class="panel-head"><h2>{{ $t('اللي حصل') }}</h2></div>
          <div class="panel-body flush">
            <div v-for="(e, i) in detail.events" :key="i" class="p-row">
              <span class="grow">
                <strong class="sm">{{ APPT_STATUS[e.status] || e.status }}</strong>
                <template v-if="e.note"><br><span class="caption t-2">{{ e.note }}</span></template><br>
                <span class="caption t-3">{{ e.actor_label || '—' }} · {{ fmtDate(e.at, true) }}</span>
              </span>
            </div>
          </div>
        </section>
      </div>
      <template v-if="detail && canManage" #footer>
        <template v-if="live">
          <UiButton v-if="detail.appointment.status === 'booked'" variant="primary" icon="check" @click="setStatus('confirmed')">{{ $t('تأكيد') }}</UiButton>
          <UiButton v-if="['booked', 'confirmed'].includes(detail.appointment.status)" icon="user" @click="setStatus('arrived')">{{ $t('وصل') }}</UiButton>
          <UiButton v-if="detail.appointment.status === 'arrived'" icon="play" @click="setStatus('in_progress')">{{ $t('ابدأ') }}</UiButton>
          <UiButton variant="primary" icon="cash" @click="openFinish">{{ $t('خلص وحاسب') }}</UiButton>
          <UiMenu :items="moreItems" align="end"><template #trigger><UiButton icon="dots" :aria-label="$t('إجراءات أخرى')" /></template></UiMenu>
        </template>
      </template>
    </UiDrawer>

    <!-- booking: pick the services, then pick from the times that are actually free -->
    <UiModal :open="bookOpen" :title="$t('حجز جديد')" width="680px" @close="bookOpen = false">
      <div class="stack">
        <div class="form-grid">
          <UiField v-if="branches.length > 1" :label="$t('الفرع')" v-slot="x"><UiSelect :id="x.id" v-model="book.branch_id" :options="branchOptions" /></UiField>
          <UiField :label="$t('مع مين')" v-slot="x"><UiSelect :id="x.id" v-model="book.staff_id" :options="staffOptions" /></UiField>
          <UiField :label="$t('اليوم')" v-slot="x"><UiInput :id="x.id" v-model="book.date" type="date" /></UiField>
        </div>
        <UiField :label="$t('الخدمات')" required v-slot="x">
          <div class="row wrap" :id="x.id">
            <button v-for="s in servicesList" :key="s.product_id" type="button" class="chip" :class="{ on: book.product_ids.includes(s.product_id) }" @click="toggleService(s.product_id)">
              {{ s.name }} · {{ s.duration_minutes }}{{ $t('د') }}
            </button>
          </div>
        </UiField>
        <div class="row between">
          <span class="caption t-3">{{ $t('المدة {0} دقيقة · {1}', [bookMinutes, fmtMoney(bookTotal, currency)]) }}</span>
          <UiButton size="sm" icon="search" :loading="slotsBusy" :disabled="!book.product_ids.length" @click="loadSlots">{{ $t('وريني الفاضي') }}</UiButton>
        </div>
        <div v-if="slots.length" class="row wrap">
          <button v-for="s in slots" :key="s.at" type="button" class="chip" :class="{ on: book.at === s.at }" @click="book.at = s.at">{{ fmtTime(s.at) }}</button>
        </div>
        <p v-else-if="searched" class="caption t-3">{{ $t('مفيش أوقات فاضية في اليوم ده — جرّب يوم تاني أو شخص تاني.') }}</p>

        <div class="form-grid">
          <UiField :label="$t('العميل')" v-slot="x">
            <UiInput :id="x.id" v-model="customerQ" icon="search" :placeholder="$t('ابحث بالاسم أو الرقم')" @enter="findCustomers" />
          </UiField>
          <UiField :label="$t('اسم من غير حساب')" v-slot="x"><UiInput :id="x.id" v-model="book.customer_label" /></UiField>
          <UiField :label="$t('التليفون')" v-slot="x"><UiInput :id="x.id" v-model="book.phone" type="tel" mono /></UiField>
        </div>
        <div v-if="customerHits.length" class="row wrap">
          <button v-for="c in customerHits" :key="c.id" type="button" class="chip" :class="{ on: book.customer_id === c.id }" @click="pickCustomer(c)">{{ c.name }} · {{ c.phone }}</button>
        </div>
        <UiField :label="$t('ملاحظة')" v-slot="x"><UiInput :id="x.id" v-model="book.note" /></UiField>
      </div>
      <template #footer>
        <UiButton variant="primary" :loading="busy === 'book'" :disabled="!book.at || !book.product_ids.length || !(book.customer_id || book.customer_label)" @click="submitBook">{{ $t('احجز') }}</UiButton>
        <UiButton variant="ghost" @click="bookOpen = false">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>

    <!-- finishing: what a package covers, what a deposit already paid, and what is left -->
    <UiModal :open="finishOpen" :title="$t('خلص وحاسب')" @close="finishOpen = false">
      <div v-if="detail" class="stack">
        <dl class="kv">
          <dt>{{ $t('الخدمات') }}</dt><dd class="num">{{ fmtMoney(detail.appointment.total, currency) }}</dd>
          <template v-if="coverAmount > 0"><dt class="t-ok">{{ $t('من الباقة') }}</dt><dd class="num t-ok">− {{ fmtMoney(coverAmount, currency) }}</dd></template>
          <template v-if="Number(detail.appointment.deposit_paid) > 0"><dt>{{ $t('عربون مدفوع') }}</dt><dd class="num">− {{ fmtMoney(detail.appointment.deposit_paid, currency) }}</dd></template>
          <dt><strong>{{ $t('المطلوب دلوقتي') }}</strong></dt><dd class="num"><strong>{{ fmtMoney(dueNow, currency) }}</strong></dd>
        </dl>
        <UiField v-if="packages.length" :label="$t('ادفع من باقة')" v-slot="x">
          <UiSelect :id="x.id" v-model="finish.membership_id" :options="packageOptions" />
        </UiField>
        <UiField v-if="dueNow > 0" :label="$t('طريقة الدفع')" v-slot="x"><UiSelect :id="x.id" v-model="finish.method" :options="methodOptions" /></UiField>
        <UiField :label="$t('ملاحظة')" v-slot="x"><UiInput :id="x.id" v-model="finish.note" /></UiField>
      </div>
      <template #footer>
        <UiButton variant="primary" :loading="busy === 'finish'" @click="submitFinish">{{ $t('تحصيل وإقفال') }}</UiButton>
        <UiButton variant="ghost" @click="finishOpen = false">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>

    <UiModal :open="depositOpen" :title="$t('عربون حجز')" @close="depositOpen = false">
      <div class="stack">
        <UiAlert tone="info">{{ $t('العربون بيتحط في درج الوردية دلوقتي، وبينزل من الفاتورة النهائية — مش خصم.') }}</UiAlert>
        <UiField :label="$t('المبلغ')" required v-slot="x"><UiInput :id="x.id" v-model.number="deposit.amount" type="number" min="0" inputmode="decimal" /></UiField>
        <UiSwitch v-model="deposit.from_drawer" :label="$t('حطه في درج الكاشير')" />
      </div>
      <template #footer>
        <UiButton variant="primary" :loading="busy === 'deposit'" :disabled="!(Number(deposit.amount) > 0)" @click="submitDeposit">{{ $t('تسجيل') }}</UiButton>
        <UiButton variant="ghost" @click="depositOpen = false">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>

    <!-- working hours: the shop's own day, and anybody whose day differs from it -->
    <UiDrawer :open="hoursOpen" :title="$t('مواعيد العمل')" width="640px" @close="hoursOpen = false">
      <div class="stack lg">
        <UiAlert tone="info">{{ $t('الأوقات الفاضية بتتحسب من هنا. لو حد ليه مواعيد مختلفة، اختاره وحدد أيامه — غير كده بيمشي على مواعيد {place}.') }}</UiAlert>
        <div class="form-grid">
          <UiField v-if="branches.length > 1" :label="$t('الفرع')" v-slot="x"><UiSelect :id="x.id" v-model="hours.branch_id" :options="branchOptions" @update:model-value="loadHours" /></UiField>
          <UiField :label="$t('لمين')" v-slot="x"><UiSelect :id="x.id" v-model="hours.user_id" :options="hoursWho" @update:model-value="loadHours" /></UiField>
        </div>
        <div v-for="(day, i) in hours.days" :key="i" class="row wrap hours-row">
          <UiSwitch :model-value="day.on" :label="WEEKDAYS[i]" @update:model-value="(v: boolean) => (day.on = v)" />
          <UiInput v-model="day.from_time" type="time" :disabled="!day.on" style="max-width:130px" />
          <UiInput v-model="day.to_time" type="time" :disabled="!day.on" style="max-width:130px" />
        </div>
      </div>
      <template #footer>
        <UiButton variant="primary" :loading="busy === 'hours'" @click="saveHours">{{ $t('حفظ المواعيد') }}</UiButton>
      </template>
    </UiDrawer>
  </div>
</template>
<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiAlert, UiBadge, UiButton, UiDrawer, UiEmpty, UiField, UiInput, UiMenu, UiModal, UiPagination, UiSelect, UiSwitch, UiTable, confirm, fmtDate, fmtMoney, fmtNum, fmtTime, prompt, toast } from '../../ui';
import { api, errText, qs as query } from '../../api';
import { can, hasModule, me } from '../session';
import { useQueryState } from '../../shell/useQuery';
import { t } from '../../i18n';
import { APPT_STATUS, APPT_TONE, WEEKDAYS } from '../services';

const route = useRoute();
const f = useQueryState({ branch_id: '', from: '', to: '', staff_id: '', status: '', q: '' });
const items = ref<any[]>([]); const total = ref(0); const loading = ref(true); const busy = ref('');
const limit = 50; const offset = ref(0);
const detail = ref<any>(null);
const branches = ref<any[]>([]); const staffList = ref<any[]>([]); const servicesList = ref<any[]>([]);
const bookOpen = ref(false); const finishOpen = ref(false); const depositOpen = ref(false); const hoursOpen = ref(false);
const slots = ref<any[]>([]); const slotsBusy = ref(false); const searched = ref(false);
const customerQ = ref(''); const customerHits = ref<any[]>([]); const packages = ref<any[]>([]);
const book = reactive<any>({ branch_id: '', staff_id: '', date: '', product_ids: [] as string[], at: '', customer_id: '', customer_label: '', phone: '', note: '' });
const finish = reactive<any>({ membership_id: '', method: 'cash', note: '' });
const deposit = reactive<any>({ amount: 0, from_drawer: true });
const hours = reactive<any>({ branch_id: '', user_id: '', days: WEEKDAYS.map(() => ({ on: false, from_time: '10:00', to_time: '22:00' })) });

const currency = computed(() => me.value?.tenant.currency || 'EGP');
const canManage = computed(() => can('appointment.manage'));
const live = computed(() => detail.value && ['booked', 'confirmed', 'arrived', 'in_progress'].includes(detail.value.appointment.status));
const branchOptions = computed(() => branches.value.map((b: any) => ({ value: b.id, label: b.name })));
// the filter starts on every branch, so its empty value has to be an option or the box shows blank
const branchFilter = computed(() => [{ value: '', label: t('كل الفروع') }, ...branchOptions.value]);
const staffOptions = computed(() => [{ value: '', label: t('أي حد') }, ...staffList.value.map((s: any) => ({ value: s.id, label: s.name }))]);
const staffFilter = computed(() => [{ value: '', label: t('كل الفريق') }, ...staffList.value.map((s: any) => ({ value: s.id, label: s.name }))]);
const hoursWho = computed(() => [{ value: '', label: t('مواعيد {place}') }, ...staffList.value.map((s: any) => ({ value: s.id, label: s.name }))]);
const statusFilter = computed(() => [{ value: '', label: t('كل الحالات') }, ...Object.entries(APPT_STATUS).map(([value, label]) => ({ value, label }))]);
const methodOptions = computed(() => [{ value: 'cash', label: t('كاش') }, { value: 'card', label: t('كارت') }, { value: 'wallet', label: t('محفظة') }, { value: 'transfer', label: t('تحويل') }, { value: 'credit', label: t('على الحساب') }]);
const packageOptions = computed(() => [{ value: '', label: t('من غير باقة') }, ...packages.value.map((m: any) => ({ value: m.id, label: `${m.name} · ${m.kind === 'sessions' ? t('{0} جلسة', [m.sessions_left]) : fmtMoney(m.credit_left, currency.value)}` }))]);
const bookMinutes = computed(() => servicesList.value.filter((s) => book.product_ids.includes(s.product_id)).reduce((n, s) => n + Number(s.duration_minutes), 0));
const bookTotal = computed(() => servicesList.value.filter((s) => book.product_ids.includes(s.product_id)).reduce((n, s) => n + Number(s.price), 0));
const coverAmount = computed(() => {
  if (!finish.membership_id || !detail.value) return 0;
  const m = packages.value.find((x: any) => x.id === finish.membership_id);
  if (!m) return 0;
  const ok = (l: any) => !m.product_ids?.length || m.product_ids.includes(l.product_id);
  let left = m.kind === 'sessions' ? m.sessions_left : Infinity;
  let credit = m.kind === 'credit' ? m.credit_left : Infinity;
  let sum = 0;
  for (const l of detail.value.lines) {
    if (!ok(l)) continue;
    if (m.kind === 'sessions') { if (left <= 0) break; left -= 1; } else { if (credit < Number(l.price)) continue; credit -= Number(l.price); }
    sum += Number(l.price);
  }
  return Math.round(sum * 100) / 100;
});
const dueNow = computed(() => {
  if (!detail.value) return 0;
  const v = Number(detail.value.appointment.total) - coverAmount.value - Number(detail.value.appointment.deposit_paid || 0);
  return Math.max(0, Math.round(v * 100) / 100);
});
const moreItems = computed(() => [
  { label: t('عربون'), icon: 'wallet', action: () => { Object.assign(deposit, { amount: 0, from_drawer: true }); depositOpen.value = true; } },
  { label: t('نقل الميعاد'), icon: 'calendar', action: reschedule },
  { label: t('ماجاش'), icon: 'ban', action: () => setStatus('no_show') },
  { sep: true },
  { label: t('إلغاء الحجز'), icon: 'trash', danger: true, action: cancel },
]);
const columns = computed(() => [
  { key: 'starts_at', label: t('الميعاد'), width: '110px' },
  { key: 'customer_label', label: t('العميل') },
  { key: 'staff_name', label: t('مع'), width: '130px' },
  { key: 'duration_minutes', label: t('المدة'), num: true, align: 'end' as const, width: '90px' },
  { key: 'total', label: t('الإجمالي'), num: true, align: 'end' as const, width: '120px' },
  { key: 'status', label: t('الحالة'), width: '120px' },
]);

function toggleService(id: string) {
  const i = book.product_ids.indexOf(id);
  if (i < 0) book.product_ids.push(id); else book.product_ids.splice(i, 1);
  book.at = ''; slots.value = []; searched.value = false;
}
async function loadSlots() {
  slotsBusy.value = true; searched.value = true;
  try {
    const r = await api.get('/api/v1/appointments/slots' + query({ branch_id: book.branch_id, date: book.date, product_ids: book.product_ids.join(','), staff_id: book.staff_id || undefined }));
    slots.value = r.slots;
  } catch (e) { slots.value = []; toast.error(errText(e)); } finally { slotsBusy.value = false; }
}
async function findCustomers() {
  if (!customerQ.value.trim()) return;
  try { customerHits.value = (await api.get('/api/v1/customers/search' + query({ q: customerQ.value.trim() }))).items; }
  catch (e) { toast.error(errText(e)); }
}
function pickCustomer(c: any) { book.customer_id = c.id; book.customer_label = c.name; book.phone = c.phone || ''; customerHits.value = []; }
function openBook() {
  Object.assign(book, { branch_id: f.value.branch_id || branches.value[0]?.id || '', staff_id: '', date: new Date().toISOString().slice(0, 10), product_ids: [], at: '', customer_id: '', customer_label: '', phone: '', note: '' });
  slots.value = []; searched.value = false; customerHits.value = []; customerQ.value = '';
  bookOpen.value = true;
}
async function submitBook() {
  busy.value = 'book';
  try {
    const r = await api.post('/api/v1/appointments', {
      branch_id: book.branch_id, starts_at: book.at, product_ids: book.product_ids,
      staff_id: book.staff_id || null, customer_id: book.customer_id || null,
      customer_label: book.customer_label.trim() || null, phone: book.phone.trim() || null, note: book.note.trim() || null,
    });
    bookOpen.value = false; toast.success(t('الحجز {0} اتسجل', [r.appointment.code])); await reload();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function open(id: string) {
  try {
    detail.value = await api.get(`/api/v1/appointments/${id}`);
    packages.value = [];
    if (hasModule('memberships') && detail.value.appointment.customer_id) {
      try { packages.value = (await api.get(`/api/v1/customers/${detail.value.appointment.customer_id}/memberships`)).items.filter((m: any) => m.status === 'active'); } catch { packages.value = []; }
    }
  } catch (e) { toast.error(errText(e)); }
}
async function setStatus(status: string) {
  try { detail.value = await api.post(`/api/v1/appointments/${detail.value.appointment.id}/status`, { status }); await reload(); }
  catch (e) { toast.error(errText(e)); }
}
async function cancel() {
  const reason = await prompt({ title: t('إلغاء الحجز'), label: t('السبب'), confirmLabel: t('إلغاء الحجز'), danger: true });
  if (!reason) return;
  try { detail.value = await api.post(`/api/v1/appointments/${detail.value.appointment.id}/cancel`, { reason }); await reload(); }
  catch (e) { toast.error(errText(e)); }
}
async function reschedule() {
  const when = await prompt({ title: t('نقل الميعاد'), label: t('الميعاد الجديد'), message: t('اكتبه بالشكل ده: 2026-10-05 18:30'), confirmLabel: t('انقل') });
  if (!when) return;
  const d = new Date(when.replace(' ', 'T'));
  if (Number.isNaN(d.getTime())) return toast.error(t('الوقت مش صالح'));
  try { detail.value = await api.post(`/api/v1/appointments/${detail.value.appointment.id}/reschedule`, { starts_at: d.toISOString() }); toast.success(t('اتنقل')); await reload(); }
  catch (e) { toast.error(errText(e)); }
}
function openFinish() { Object.assign(finish, { membership_id: '', method: 'cash', note: '' }); finishOpen.value = true; }
async function submitFinish() {
  busy.value = 'finish';
  try {
    const r = await api.post(`/api/v1/appointments/${detail.value.appointment.id}/finish`, {
      payments: dueNow.value > 0 ? [{ method: finish.method, amount: dueNow.value }] : [],
      membership_id: finish.membership_id || null, note: finish.note.trim() || null,
    });
    finishOpen.value = false; detail.value = r;
    toast.success(r.sale ? t('اتحاسب — فاتورة {0}', [r.sale.code]) : t('اتقفل'));
    await reload();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function submitDeposit() {
  busy.value = 'deposit';
  try { detail.value = await api.post(`/api/v1/appointments/${detail.value.appointment.id}/deposit`, { amount: Number(deposit.amount), from_drawer: deposit.from_drawer }); depositOpen.value = false; toast.success(t('العربون اتسجل')); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function loadHours() {
  try {
    const meta = await api.get('/api/v1/services/meta');
    const mine = meta.hours.filter((h: any) => h.branch_id === hours.branch_id && (h.user_id || '') === (hours.user_id || ''));
    hours.days = WEEKDAYS.map((_, i) => {
      const h = mine.find((x: any) => Number(x.weekday) === i);
      return h ? { on: true, from_time: String(h.from_time).slice(0, 5), to_time: String(h.to_time).slice(0, 5) } : { on: false, from_time: '10:00', to_time: '22:00' };
    });
  } catch (e) { toast.error(errText(e)); }
}
async function saveHours() {
  busy.value = 'hours';
  try {
    await api.put('/api/v1/work-hours', {
      branch_id: hours.branch_id, user_id: hours.user_id || null,
      days: hours.days.map((d: any, i: number) => (d.on ? { weekday: i, from_time: d.from_time, to_time: d.to_time } : null)).filter(Boolean),
    });
    toast.success(t('اتحفظت'));
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function reload() {
  loading.value = true;
  try {
    const r = await api.get('/api/v1/appointments' + query({ ...f.value, limit, offset: offset.value }));
    items.value = r.items; total.value = r.total;
  } catch (e) { toast.error(errText(e)); } finally { loading.value = false; }
}
async function boot() {
  try {
    const meta = await api.get('/api/v1/services/meta');
    branches.value = meta.branches; staffList.value = meta.staff; servicesList.value = meta.services;
    hours.branch_id = meta.branches[0]?.id || '';
    if (!f.value.branch_id) f.value.branch_id = '';
    await loadHours();
  } catch { /* the list still works without the pickers */ }
  await reload();
  if (route.query.open) await open(String(route.query.open));
  if (route.query.new) openBook();
}
function apply() { offset.value = 0; reload(); }
watch(() => [f.value.branch_id, f.value.staff_id, f.value.status, f.value.from, f.value.to], () => { offset.value = 0; reload(); });
boot();
</script>
<style>
.hours-row{padding:8px 0;border-bottom:1px solid var(--line)}
.hours-row:last-child{border-bottom:0}
</style>
