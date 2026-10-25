<template>
  <div class="stack lg">
    <PageHeader :title="$t('إعداد الحضانة')" :description="$t('المواعيد والقواعد، الفصول والمدرّسات، المصروفات، والباص.')" />
    <UiTabs v-model="tab" :tabs="tabs" />
    <UiSkeleton v-if="!s" :lines="8" />

    <!-- hours and rules -->
    <template v-else-if="tab === 'rules'">
      <section class="panel">
        <div class="panel-head"><h2>{{ $t('المواعيد') }}</h2></div>
        <div class="panel-body stack">
          <div class="form-grid">
            <UiField :label="$t('بتفتح الساعة')" v-slot="x"><UiInput :id="x.id" v-model="r.opens_at" type="time" dir="ltr" /></UiField>
            <UiField :label="$t('آخر ميعاد استلام (يوم كامل)')" v-slot="x"><UiInput :id="x.id" v-model="r.closes_at" type="time" dir="ltr" /></UiField>
            <UiField :label="$t('آخر ميعاد استلام (نص يوم)')" v-slot="x"><UiInput :id="x.id" v-model="r.half_day_until" type="time" dir="ltr" /></UiField>
          </div>
          <div class="stack sm-gap"><span class="sm t-2">{{ $t('أيام الشغل') }}</span>
            <div class="nc-days"><button v-for="(dname, i) in DAYS()" :key="i" type="button" class="nc-day" :class="{ on: r.working_days.includes(i) }" @click="toggle(r.working_days, i)">{{ dname }}</button></div></div>
        </div>
      </section>
      <section class="panel">
        <div class="panel-head"><h2>{{ $t('رسايل أولياء الأمور') }}</h2></div>
        <div class="panel-body stack">
          <UiSwitch v-model="r.notify_in" :label="$t('رسالة لما الطفل يوصل')" />
          <UiSwitch v-model="r.notify_out" :label="$t('رسالة لما الطفل يتسلّم (مين استلمه وإمتى)')" />
          <div class="form-grid">
            <UiField :label="$t('رسالة «لسه ماوصلش» الساعة')" :hint="$t('للأطفال المنتظرين ومن غير إذن غياب — مرة في اليوم')" v-slot="x"><UiInput :id="x.id" v-model="r.absence_alert_at" type="time" dir="ltr" /></UiField>
            <UiField :label="$t('تقرير اليوم يتبعت الساعة')" v-slot="x"><UiInput :id="x.id" v-model="r.report_at" type="time" dir="ltr" /></UiField>
          </div>
          <UiSwitch v-model="r.auto_report" :label="$t('ابعت تقرير اليوم لوحده في ميعاده')" :hint="$t('لو مقفول، المدرّسة بتبعته بإيدها من الفصل')" />
        </div>
      </section>
      <section v-if="hasModule('nursery_fees')" class="panel">
        <div class="panel-head"><h2>{{ $t('المصروفات والغرامات') }}</h2></div>
        <div class="panel-body form-grid">
          <UiField :label="$t('خصم الإخوات %')" :hint="$t('على الطفل التاني وما بعده، للمصروفات اللي بتسمح')" v-slot="x"><UiInput :id="x.id" v-model="r.sibling_discount_pct" type="number" dir="ltr" /></UiField>
          <UiField :label="$t('المطالبة بتطلع يوم')" :hint="$t('من كل شهر (1–28)')" v-slot="x"><UiInput :id="x.id" v-model="r.bill_day" type="number" dir="ltr" /></UiField>
          <UiField :label="$t('مهلة السداد (أيام)')" v-slot="x"><UiInput :id="x.id" v-model="r.due_days" type="number" dir="ltr" /></UiField>
          <UiField :label="$t('غرامة تأخير الاستلام')" :hint="$t('0 = من غير غرامة')" v-slot="x"><UiInput :id="x.id" v-model="r.late_fee" type="number" dir="ltr" /></UiField>
          <UiField :label="$t('لكل (دقيقة)')" v-slot="x"><UiInput :id="x.id" v-model="r.late_block_minutes" type="number" dir="ltr" /></UiField>
          <UiField :label="$t('سماح قبل الغرامة (دقيقة)')" v-slot="x"><UiInput :id="x.id" v-model="r.late_grace_minutes" type="number" dir="ltr" /></UiField>
        </div>
      </section>
      <div><UiButton v-if="can('nursery.manage')" variant="primary" icon="check" :loading="busy === 'rules'" @click="saveRules">{{ $t('حفظ') }}</UiButton></div>
    </template>

    <!-- rooms -->
    <template v-else-if="tab === 'rooms'">
      <div class="row between"><span class="sm t-2">{{ $t('السعة هي أقصى عدد أطفال مسجّلين، والنسبة هي عدد الأطفال لكل مدرّسة قبل ما الفصل يبقى ناقص.') }}</span>
        <UiButton v-if="can('nursery.manage')" variant="primary" icon="plus" @click="openRoom()">{{ $t('فصل جديد') }}</UiButton></div>
      <UiEmpty v-if="!s.rooms.length" icon="baby" :title="$t('لسه مفيش فصول')" :text="$t('مثال: الرُّضّع (0–12 شهر)، Baby class (1–2 سنة)، KG1، KG2.')" />
      <div class="ns-cards">
        <article v-for="x in s.rooms" :key="x.id" class="panel ns-room" :style="x.color ? { '--rc': x.color } : {}">
          <div class="panel-body stack sm-gap">
            <div class="row between"><strong>{{ x.name }}</strong><UiButton v-if="can('nursery.manage')" size="sm" variant="ghost" icon="edit" :aria-label="$t('تعديل')" @click="openRoom(x)" /></div>
            <span class="caption t-3">{{ $t('السن: {0} لـ {1}', [ageFrom(x.age_from_months), ageText(x.age_to_months)]) }}</span>
            <span class="sm">{{ $t('{0} مسجّل من {1} · مدرّسة لكل {2}', [x.enrolled, x.capacity, x.ratio]) }}</span>
            <span class="caption" :class="x.staff.length ? 't-2' : 't-bad'">{{ x.staff.length ? x.staff.map((p: any) => p.role === 'lead' ? p.name : `${p.name} (${$t('مساعدة')})`).join('، ') : $t('مفيش مدرّسات على الفصل') }}</span>
          </div>
        </article>
      </div>
    </template>

    <!-- fees -->
    <template v-else-if="tab === 'fees'">
      <div class="row between"><span class="sm t-2">{{ $t('المصروفات اللي بتتحدد لكل طفل، وبتطلع في مطالبته الشهرية.') }}</span>
        <UiButton v-if="can('nursery.manage')" variant="primary" icon="plus" @click="openFee()">{{ $t('مصروف جديد') }}</UiButton></div>
      <UiTable :columns="feeCols" :rows="s.fees" clickable @row-click="(x: any) => can('nursery.manage') && openFee(x)" :empty-title="$t('لسه مفيش مصروفات')" :empty-text="$t('ابدأ بالمصروفات الشهرية لكل برنامج ورسوم التسجيل والباص.')">
        <template #cell-kind="{ row }">{{ FEE_KINDS().find((k) => k.value === row.kind)?.label }}<template v-if="row.program"> · {{ programText(row.program) }}</template></template>
        <template #cell-period="{ row }">{{ row.period === 'monthly' ? $t('شهري') : $t('مرة واحدة') }}</template>
        <template #cell-amount="{ row }"><span class="num">{{ fmtMoney(row.amount, currency) }}</span></template>
        <template #cell-sibling_discount="{ row }">{{ row.sibling_discount ? $t('أيوه') : $t('لأ') }}</template>
      </UiTable>
    </template>

    <!-- the bus -->
    <template v-else-if="tab === 'bus'">
      <div class="row between"><span class="sm t-2">{{ $t('كل خط بمحطاته بالترتيب ومواعيد الصبح والضهر. الطفل بيتحدد على محطة من ملفه.') }}</span>
        <UiButton v-if="can('nursery.manage')" variant="primary" icon="plus" @click="openRoute()">{{ $t('خط جديد') }}</UiButton></div>
      <UiEmpty v-if="!s.routes.length" icon="bus" :title="$t('لسه مفيش خطوط')" />
      <section v-for="x in s.routes" :key="x.id" class="panel">
        <div class="panel-head"><div class="stack" style="gap:0"><h2>{{ x.name }}</h2><span class="caption t-3">{{ [x.vehicle, x.driver_name, x.driver_phone].filter(Boolean).join(' · ') }} · {{ $t('{0} طفل', [x.riders]) }}</span></div>
          <div class="row" style="gap:6px"><UiButton v-if="can('nursery.manage')" size="sm" variant="ghost" icon="edit" @click="openRoute(x)">{{ $t('تعديل') }}</UiButton><UiButton size="sm" variant="secondary" icon="plus" @click="openStop(x)">{{ $t('محطة') }}</UiButton></div></div>
        <div class="panel-body flush">
          <UiEmpty v-if="!stopsOf[x.id]?.length" :title="$t('مفيش محطات لسه')" />
          <div v-for="st in stopsOf[x.id] || []" :key="st.id" class="nf-row"><span class="num caption t-3">{{ st.sort }}</span><strong class="sm grow">{{ st.name }}</strong><span class="caption t-3 num">{{ st.am_time || '—' }} / {{ st.pm_time || '—' }}</span><span class="caption">{{ $t('{0} طفل', [st.riders.length]) }}</span>
            <UiButton size="sm" variant="ghost" icon="edit" :aria-label="$t('تعديل')" @click="openStop(x, st)" /><UiButton size="sm" variant="ghost" icon="trash" :aria-label="$t('شيل')" @click="delStop(x, st)" /></div>
        </div>
      </section>
    </template>

    <UiModal :open="roomOpen" :title="rf.id ? $t('تعديل الفصل') : $t('فصل جديد')" @close="roomOpen = false">
      <div class="stack">
        <div class="form-grid">
          <UiField :label="$t('اسم الفصل')" v-slot="x"><UiInput :id="x.id" v-model="rf.name" /></UiField>
          <UiField v-if="s && s.branches.length > 1" :label="$t('الفرع')" v-slot="x"><UiSelect :id="x.id" v-model="rf.branch_id" :options="s.branches.map((b: any) => ({ value: b.id, label: b.name }))" /></UiField>
          <UiField :label="$t('السن من (شهر)')" :hint="ageFrom(Number(rf.age_from_months))" v-slot="x"><UiInput :id="x.id" v-model="rf.age_from_months" type="number" dir="ltr" /></UiField>
          <UiField :label="$t('السن لحد (شهر)')" :hint="ageText(Number(rf.age_to_months))" v-slot="x"><UiInput :id="x.id" v-model="rf.age_to_months" type="number" dir="ltr" /></UiField>
          <UiField :label="$t('السعة')" v-slot="x"><UiInput :id="x.id" v-model="rf.capacity" type="number" dir="ltr" /></UiField>
          <UiField :label="$t('أطفال لكل مدرّسة')" v-slot="x"><UiInput :id="x.id" v-model="rf.ratio" type="number" dir="ltr" /></UiField>
          <UiField :label="$t('اللون')" v-slot="x"><UiInput :id="x.id" v-model="rf.color" type="color" /></UiField>
        </div>
        <div class="stack sm-gap"><span class="sm t-2">{{ $t('المدرّسات') }}</span>
          <div class="ns-staff">
            <label v-for="u in s?.staff || []" :key="u.id" class="ns-pick" :class="{ on: rf.staff[u.id] }">
              <input type="checkbox" :checked="!!rf.staff[u.id]" @change="pickStaff(u.id)" />
              <span class="grow sm">{{ u.name }}</span>
              <select v-if="rf.staff[u.id]" v-model="rf.staff[u.id]" class="ns-mini" :aria-label="$t('الدور')"><option value="lead">{{ $t('أساسية') }}</option><option value="assistant">{{ $t('مساعدة') }}</option></select>
            </label>
          </div>
        </div>
        <UiButton v-if="rf.id" variant="ghost" icon="trash" @click="archiveRoom">{{ $t('أرشفة الفصل') }}</UiButton>
      </div>
      <template #footer><UiButton variant="primary" icon="check" :disabled="!rf.name" :loading="busy === 'room'" @click="saveRoom">{{ $t('حفظ') }}</UiButton></template>
    </UiModal>

    <UiModal :open="feeOpen" :title="ff.id ? $t('تعديل المصروف') : $t('مصروف جديد')" size="sm" @close="feeOpen = false">
      <div class="stack">
        <UiField :label="$t('الاسم')" v-slot="x"><UiInput :id="x.id" v-model="ff.name" :placeholder="$t('مصروفات شهرية — يوم كامل')" /></UiField>
        <UiField :label="$t('النوع')" v-slot="x"><UiSelect :id="x.id" v-model="ff.kind" :options="FEE_KINDS()" /></UiField>
        <UiField v-if="ff.kind === 'tuition'" :label="$t('البرنامج')" :hint="$t('بيتحط لوحده للأطفال اللي في البرنامج ده وقت التسجيل')" v-slot="x"><UiSelect :id="x.id" v-model="ff.program" :options="[{ value: '', label: '—' }, ...PROGRAMS()]" /></UiField>
        <UiField :label="$t('بيتحاسب')" v-slot="x"><UiSelect :id="x.id" v-model="ff.period" :options="[{ value: 'monthly', label: $t('كل شهر') }, { value: 'once', label: $t('مرة واحدة') }]" /></UiField>
        <UiField :label="$t('المبلغ')" v-slot="x"><UiInput :id="x.id" v-model="ff.amount" type="number" dir="ltr" /></UiField>
        <UiSwitch v-model="ff.sibling_discount" :label="$t('عليه خصم الإخوات')" />
      </div>
      <template #footer>
        <UiButton variant="primary" icon="check" :disabled="!ff.name || ff.amount === ''" :loading="busy === 'fee'" @click="saveFee(false)">{{ $t('حفظ') }}</UiButton>
        <UiButton v-if="ff.id" variant="ghost" icon="trash" @click="saveFee(true)">{{ $t('أرشفة') }}</UiButton>
      </template>
    </UiModal>

    <UiModal :open="routeOpen" :title="bf.id ? $t('تعديل الخط') : $t('خط جديد')" size="sm" @close="routeOpen = false">
      <div class="stack">
        <UiField :label="$t('اسم الخط')" v-slot="x"><UiInput :id="x.id" v-model="bf.name" :placeholder="$t('خط المعادي')" /></UiField>
        <UiField :label="$t('العربية')" v-slot="x"><UiInput :id="x.id" v-model="bf.vehicle" :placeholder="$t('ميكروباص أبيض — ن ص ر 1234')" /></UiField>
        <UiField :label="$t('السواق')" v-slot="x"><UiInput :id="x.id" v-model="bf.driver_name" /></UiField>
        <UiField :label="$t('موبايل السواق')" v-slot="x"><UiInput :id="x.id" v-model="bf.driver_phone" dir="ltr" /></UiField>
        <UiField :label="$t('مشرفة الباص')" :hint="$t('بتشغّل الرحلة من موبايلها')" v-slot="x"><UiSelect :id="x.id" v-model="bf.supervisor_id" :options="[{ value: '', label: '—' }, ...(s?.staff || []).map((u: any) => ({ value: u.id, label: u.name }))]" /></UiField>
      </div>
      <template #footer><UiButton variant="primary" icon="check" :disabled="!bf.name" :loading="busy === 'route'" @click="saveRoute">{{ $t('حفظ') }}</UiButton></template>
    </UiModal>

    <UiModal :open="stopOpen" :title="sf.id ? $t('تعديل المحطة') : $t('محطة جديدة')" size="sm" @close="stopOpen = false">
      <div class="stack">
        <UiField :label="$t('المحطة')" v-slot="x"><UiInput :id="x.id" v-model="sf.name" :placeholder="$t('ميدان الحرية — قدام البنك')" /></UiField>
        <UiField :label="$t('الترتيب')" v-slot="x"><UiInput :id="x.id" v-model="sf.sort" type="number" dir="ltr" /></UiField>
        <div class="form-grid">
          <UiField :label="$t('ميعاد الصبح')" v-slot="x"><UiInput :id="x.id" v-model="sf.am_time" type="time" dir="ltr" /></UiField>
          <UiField :label="$t('ميعاد الضهر')" v-slot="x"><UiInput :id="x.id" v-model="sf.pm_time" type="time" dir="ltr" /></UiField>
        </div>
      </div>
      <template #footer><UiButton variant="primary" icon="check" :disabled="!sf.name" @click="saveStop">{{ $t('حفظ') }}</UiButton></template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiButton, UiEmpty, UiField, UiInput, UiModal, UiSelect, UiSkeleton, UiSwitch, UiTable, UiTabs, confirm, fmtMoney, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, hasModule, me } from '../session';
import { t } from '../../i18n';
import { DAYS, FEE_KINDS, PROGRAMS, ageFrom, ageText, programText } from '../nursery';
import '../nursery.css';

/** Everything a nursery decides once: its hours and rules, its rooms and who runs them, its fees, its bus. */
const route = useRoute(); const router = useRouter();
const s = ref<any>(null); const busy = ref(''); const tab = ref(String(route.query.tab || 'rules'));
const currency = computed(() => me.value?.tenant.currency || 'EGP');
const tabs = computed(() => [
  { key: 'rules', label: t('المواعيد والقواعد') }, { key: 'rooms', label: t('الفصول'), count: s.value?.rooms.length },
  ...(hasModule('nursery_fees') ? [{ key: 'fees', label: t('المصروفات'), count: s.value?.fees.length }] : []),
  ...(hasModule('nursery_bus') ? [{ key: 'bus', label: t('الباص'), count: s.value?.routes.length }] : []),
]);
const feeCols = computed(() => [{ key: 'name', label: t('المصروف') }, { key: 'kind', label: t('النوع') }, { key: 'period', label: t('بيتحاسب'), width: '120px' }, { key: 'amount', label: t('المبلغ'), num: true, width: '140px' }, { key: 'sibling_discount', label: t('خصم الإخوات'), width: '120px' }]);
watch(tab, (v) => router.replace({ query: { ...route.query, tab: v } }));

const r = reactive<any>({ working_days: [] });
const stopsOf = reactive<Record<string, any[]>>({});
async function load() {
  try {
    s.value = await api.get('/api/v1/nursery/setup');
    Object.assign(r, JSON.parse(JSON.stringify(s.value.settings)));
    for (const x of s.value.routes) stopsOf[x.id] = (await api.get(`/api/v1/nursery/bus/routes/${x.id}`)).stops;
  } catch (e) { toast.error(errText(e)); }
}
function toggle(list: number[], i: number) { const k = list.indexOf(i); k >= 0 ? list.splice(k, 1) : list.push(i); list.sort(); }
async function saveRules() {
  busy.value = 'rules';
  const num = (v: any) => Number(v) || 0;
  try {
    await api.put('/api/v1/nursery/settings', { ...r, late_grace_minutes: num(r.late_grace_minutes), late_block_minutes: Math.max(5, num(r.late_block_minutes)), late_fee: num(r.late_fee),
      sibling_discount_pct: num(r.sibling_discount_pct), bill_day: Math.min(28, Math.max(1, num(r.bill_day))), due_days: num(r.due_days) });
    toast.success(t('اتحفظ'));
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}

// rooms
const roomOpen = ref(false); const rf = reactive<any>({ staff: {} });
function pickStaff(id: string) { if (rf.staff[id]) delete rf.staff[id]; else rf.staff[id] = 'lead'; }
function openRoom(x?: any) {
  Object.assign(rf, x ? { id: x.id, name: x.name, branch_id: x.branch_id, age_from_months: x.age_from_months, age_to_months: x.age_to_months, capacity: x.capacity, ratio: x.ratio, color: x.color || '#5B8DEF', staff: Object.fromEntries(x.staff.map((p: any) => [p.user_id, p.role])) }
    : { id: '', name: '', branch_id: s.value.branches[0]?.id, age_from_months: 0, age_to_months: 24, capacity: 15, ratio: 6, color: '#5B8DEF', staff: {} });
  roomOpen.value = true;
}
async function saveRoom() {
  busy.value = 'room';
  const body = { branch_id: rf.branch_id, name: rf.name, age_from_months: Number(rf.age_from_months), age_to_months: Number(rf.age_to_months), capacity: Number(rf.capacity), ratio: Number(rf.ratio), color: rf.color || null };
  try {
    const x = rf.id ? await api.put(`/api/v1/nursery/rooms/${rf.id}`, body) : await api.post('/api/v1/nursery/rooms', body);
    await api.put(`/api/v1/nursery/rooms/${x.id}/staff`, { staff: Object.entries(rf.staff).map(([user_id, role]) => ({ user_id, role })) });
    roomOpen.value = false; toast.success(t('اتحفظ')); await load();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function archiveRoom() {
  if (!(await confirm({ title: t('أرشفة {0}؟', [rf.name]), danger: true }))) return;
  try { await api.put(`/api/v1/nursery/rooms/${rf.id}`, { branch_id: rf.branch_id, name: rf.name, age_from_months: Number(rf.age_from_months), age_to_months: Number(rf.age_to_months), capacity: Number(rf.capacity), ratio: Number(rf.ratio), color: rf.color, status: 'archived' }); roomOpen.value = false; await load(); }
  catch (e) { toast.error(errText(e)); }
}

// fees
const feeOpen = ref(false); const ff = reactive<any>({});
function openFee(x?: any) { Object.assign(ff, x ? { id: x.id, name: x.name, kind: x.kind, period: x.period, program: x.program || '', amount: String(x.amount), sibling_discount: x.sibling_discount } : { id: '', name: '', kind: 'tuition', period: 'monthly', program: 'full', amount: '', sibling_discount: true }); feeOpen.value = true; }
async function saveFee(archive = false) {
  busy.value = 'fee';
  const body = { name: ff.name, kind: ff.kind, period: ff.period, program: ff.kind === 'tuition' ? ff.program || null : null, amount: Number(ff.amount), sibling_discount: ff.sibling_discount, ...(archive ? { status: 'archived' } : {}) };
  try { if (ff.id) await api.put(`/api/v1/nursery/fees/${ff.id}`, body); else await api.post('/api/v1/nursery/fees', body); feeOpen.value = false; toast.success(t('اتحفظ')); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}

// bus
const routeOpen = ref(false); const bf = reactive<any>({});
function openRoute(x?: any) { Object.assign(bf, x ? { id: x.id, name: x.name, vehicle: x.vehicle || '', driver_name: x.driver_name || '', driver_phone: x.driver_phone || '', supervisor_id: x.supervisor_id || '', branch_id: x.branch_id } : { id: '', name: '', vehicle: '', driver_name: '', driver_phone: '', supervisor_id: '', branch_id: s.value.branches[0]?.id }); routeOpen.value = true; }
async function saveRoute() {
  busy.value = 'route';
  const body = { branch_id: bf.branch_id, name: bf.name, vehicle: bf.vehicle || null, driver_name: bf.driver_name || null, driver_phone: bf.driver_phone || null, supervisor_id: bf.supervisor_id || null };
  try { if (bf.id) await api.put(`/api/v1/nursery/bus/routes/${bf.id}`, body); else await api.post('/api/v1/nursery/bus/routes', body); routeOpen.value = false; await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
const stopOpen = ref(false); const sf = reactive<any>({});
function openStop(x: any, st?: any) { Object.assign(sf, st ? { route: x.id, id: st.id, name: st.name, sort: st.sort, am_time: st.am_time || '', pm_time: st.pm_time || '' } : { route: x.id, id: '', name: '', sort: (stopsOf[x.id]?.length || 0) + 1, am_time: '', pm_time: '' }); stopOpen.value = true; }
async function saveStop() {
  const body = { name: sf.name, sort: Number(sf.sort) || 0, am_time: sf.am_time || null, pm_time: sf.pm_time || null };
  try { if (sf.id) await api.put(`/api/v1/nursery/bus/stops/${sf.id}`, body); else await api.post(`/api/v1/nursery/bus/routes/${sf.route}/stops`, body); stopOpen.value = false; await load(); }
  catch (e) { toast.error(errText(e)); }
}
async function delStop(x: any, st: any) {
  if (!(await confirm({ title: t('تشيل محطة {0}؟', [st.name]), danger: true }))) return;
  try { await api.del(`/api/v1/nursery/bus/stops/${st.id}`); await load(); } catch (e) { toast.error(errText(e)); }
}
onMounted(load);
</script>
<style>
.ns-cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:12px}
.ns-room{--rc:var(--brand);border-inline-start:4px solid var(--rc)}
.ns-staff{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:6px}
.ns-pick{display:flex;gap:8px;align-items:center;padding:8px 10px;border:1px solid var(--line);border-radius:var(--r-2);cursor:pointer}
.ns-pick.on{border-color:var(--brand)}
.ns-mini{border:1px solid var(--line);border-radius:6px;background:var(--tile);color:var(--ink);padding:2px 4px;font:inherit;font-size:12px}
</style>
