<template>
  <div class="stack lg">
    <PageHeader :title="$t('طلبات التسجيل')" :description="$t('كل استفسار من التليفون أو الزيارة أو فورم «سجّل ابنك» في التطبيق، لحد ما يبقى طفل مسجّل.')">
      <template #actions><UiButton variant="primary" icon="plus" @click="openNew">{{ $t('استفسار جديد') }}</UiButton></template>
    </PageHeader>
    <UiTabs v-model="status" :tabs="tabs" />
    <UiTable :columns="cols" :rows="rows" :loading="loading" clickable @row-click="openEdit" :empty-title="$t('مفيش استفسارات هنا')" :empty-text="$t('لينك «سجّل ابنك» في تطبيق الحضانة بيجيب الاستفسارات هنا لوحده.')">
      <template #cell-child_name="{ row }"><span class="stack" style="gap:0"><strong class="sm">{{ row.child_name }}</strong><span class="caption t-3">{{ row.birthdate ? ageOf(row.birthdate) : '' }}<template v-if="row.program"> · {{ programText(row.program) }}</template></span></span></template>
      <template #cell-parent_name="{ row }"><span class="stack" style="gap:0"><span class="sm">{{ row.parent_name }}</span><a :href="`tel:${row.phone}`" class="caption mono ltr">{{ row.phone }}</a></span></template>
      <template #cell-source="{ row }">{{ SOURCES[row.source] }}</template>
      <template #cell-follow_up_on="{ row }"><span :class="row.follow_up_on && row.follow_up_on <= today ? 't-bad' : ''">{{ row.follow_up_on ? dayText(row.follow_up_on) : '—' }}</span></template>
      <template #cell-status="{ row }"><UiBadge :tone="TONE[row.status]" dot>{{ STATUS[row.status] }}</UiBadge></template>
      <template #actions="{ row }"><UiButton v-if="!row.child_id && row.status !== 'lost'" size="sm" variant="secondary" icon="check" @click="openConvert(row)">{{ $t('تسجيل') }}</UiButton><UiButton v-else-if="row.child_id" size="sm" variant="ghost" :to="`/children/${row.child_id}`">{{ $t('الملف') }}</UiButton></template>
    </UiTable>

    <UiModal :open="editOpen" :title="ef.id ? $t('استفسار {0}', [ef.code]) : $t('استفسار جديد')" @close="editOpen = false">
      <div class="stack">
        <div class="form-grid">
          <UiField :label="$t('اسم الطفل')" required v-slot="x"><UiInput :id="x.id" v-model="ef.child_name" /></UiField>
          <UiField :label="$t('تاريخ الميلاد')" v-slot="x"><UiInput :id="x.id" v-model="ef.birthdate" type="date" dir="ltr" /></UiField>
          <UiField :label="$t('ولي الأمر')" required v-slot="x"><UiInput :id="x.id" v-model="ef.parent_name" /></UiField>
          <UiField :label="$t('الموبايل')" required v-slot="x"><UiInput :id="x.id" v-model="ef.phone" dir="ltr" inputmode="tel" /></UiField>
          <UiField :label="$t('البرنامج')" v-slot="x"><UiSelect :id="x.id" v-model="ef.program" :options="[{ value: '', label: '—' }, ...PROGRAMS()]" /></UiField>
          <UiField :label="$t('عايز يبدأ')" v-slot="x"><UiInput :id="x.id" v-model="ef.wanted_start" type="date" dir="ltr" /></UiField>
          <UiField :label="$t('جه منين')" v-slot="x"><UiSelect :id="x.id" v-model="ef.source" :options="Object.entries(SOURCES).map(([value, label]) => ({ value, label }))" /></UiField>
          <UiField :label="$t('الحالة')" v-slot="x"><UiSelect :id="x.id" v-model="ef.status" :options="Object.entries(STATUS).filter(([v]) => v !== 'enrolled').map(([value, label]) => ({ value, label }))" /></UiField>
          <UiField :label="$t('متابعة يوم')" v-slot="x"><UiInput :id="x.id" v-model="ef.follow_up_on" type="date" dir="ltr" /></UiField>
        </div>
        <UiField :label="$t('ملاحظات')" v-slot="x"><UiTextarea :id="x.id" v-model="ef.note" :rows="3" /></UiField>
      </div>
      <template #footer><UiButton variant="primary" icon="check" :disabled="!ef.child_name || !ef.parent_name || ef.phone.length < 8" :loading="busy" @click="save">{{ $t('حفظ') }}</UiButton></template>
    </UiModal>

    <UiModal :open="convOpen" :title="$t('تسجيل {0}', [cv.child_name])" size="sm" @close="convOpen = false">
      <div class="stack">
        <p class="sm t-2">{{ $t('هيتعمل ملف للطفل، و{0} هيتحط في قائمته كولي أمر بيدفع ويستلم.', [cv.parent_name]) }}</p>
        <UiField v-if="setup && setup.branches.length > 1" :label="$t('الفرع')" v-slot="x"><UiSelect :id="x.id" v-model="cv.branch_id" :options="setup.branches.map((b: any) => ({ value: b.id, label: b.name }))" /></UiField>
        <UiField :label="$t('صلة القرابة')" v-slot="x"><UiSelect :id="x.id" v-model="cv.relation" :options="RELATIONS()" /></UiField>
        <UiField :label="$t('الفصل')" v-slot="x"><UiSelect :id="x.id" v-model="cv.room_id" :options="[{ value: '', label: $t('بعدين') }, ...(setup?.rooms || []).map((r: any) => ({ value: r.id, label: `${r.name} (${r.enrolled}/${r.capacity})` }))]" /></UiField>
        <UiField :label="$t('الحالة')" v-slot="x"><UiSelect :id="x.id" v-model="cv.status" :options="[{ value: 'enrolled', label: $t('مسجّل') }, { value: 'waitlist', label: $t('قائمة انتظار') }]" /></UiField>
      </div>
      <template #footer><UiButton variant="primary" icon="check" :loading="busy" @click="convert">{{ $t('سجّل') }}</UiButton></template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiBadge, UiButton, UiField, UiInput, UiModal, UiSelect, UiTable, UiTabs, UiTextarea, storeDay, toast } from '../../ui';
import { api, errText } from '../../api';
import { me } from '../session';
import { t } from '../../i18n';
import { PROGRAMS, RELATIONS, ageText, programText, dayText } from '../nursery';

/** Enquiries: a family asking about a place, followed up until their child is enrolled (or the lead is lost). */
const router = useRouter();
const rows = ref<any[]>([]); const loading = ref(true); const status = ref('open'); const busy = ref(false); const setup = ref<any>(null);
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
const today = computed(() => storeDay(tz.value));
const STATUS: Record<string, string> = { new: t('جديد'), contacted: t('اتكلمنا معاه'), visit: t('زيارة'), waitlist: t('انتظار'), enrolled: t('اتسجّل'), lost: t('مكملش') };
const TONE: Record<string, any> = { new: 'warning', contacted: 'info', visit: 'accent', waitlist: 'info', enrolled: 'success', lost: 'neutral' };
const SOURCES: Record<string, string> = { web: t('التطبيق'), phone: t('تليفون'), walk_in: t('زيارة'), referral: t('ترشيح') };
const tabs = computed(() => [{ key: 'open', label: t('مفتوحة') }, { key: 'new', label: t('جديدة') }, { key: 'enrolled', label: t('اتسجّلت') }, { key: 'lost', label: t('مكملتش') }, { key: 'all', label: t('الكل') }]);
const cols = computed(() => [{ key: 'child_name', label: t('الطفل') }, { key: 'parent_name', label: t('ولي الأمر') }, { key: 'source', label: t('جه منين'), width: '110px' }, { key: 'follow_up_on', label: t('متابعة'), width: '130px' }, { key: 'status', label: t('الحالة'), width: '130px' }]);
function ageOf(b: string) { const [by, bm, bd] = b.split('-').map(Number); const [y, m, d] = today.value.split('-').map(Number); return ageText(Math.max(0, (y - by) * 12 + (m - bm) - (d < bd ? 1 : 0))); }

async function load() { loading.value = true; try { rows.value = (await api.get(`/api/v1/nursery/enquiries?status=${status.value}`)).items; } catch (e) { toast.error(errText(e)); } finally { loading.value = false; } }
watch(status, load);

const editOpen = ref(false); const ef = reactive<any>({});
function openNew() { Object.assign(ef, { id: '', code: '', child_name: '', birthdate: '', parent_name: '', phone: '', program: '', wanted_start: '', source: 'phone', status: 'new', follow_up_on: '', note: '' }); editOpen.value = true; }
function openEdit(x: any) { Object.assign(ef, { ...x, birthdate: x.birthdate || '', program: x.program || '', wanted_start: x.wanted_start || '', follow_up_on: x.follow_up_on || '', note: x.note || '' }); editOpen.value = true; }
async function save() {
  busy.value = true;
  const body = { child_name: ef.child_name, birthdate: ef.birthdate || null, parent_name: ef.parent_name, phone: ef.phone, program: ef.program || null, wanted_start: ef.wanted_start || null, source: ef.source, note: ef.note || null, status: ef.status, follow_up_on: ef.follow_up_on || null };
  try { if (ef.id) await api.put(`/api/v1/nursery/enquiries/${ef.id}`, body); else await api.post('/api/v1/nursery/enquiries', body); editOpen.value = false; await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
const convOpen = ref(false); const cv = reactive<any>({});
async function openConvert(x: any) {
  if (!setup.value) setup.value = await api.get('/api/v1/nursery/setup').catch(() => null);
  Object.assign(cv, { id: x.id, child_name: x.child_name, parent_name: x.parent_name, branch_id: setup.value?.branches[0]?.id, room_id: '', status: 'enrolled', relation: 'mother' });
  convOpen.value = true;
}
async function convert() {
  busy.value = true;
  try { const k = await api.post(`/api/v1/nursery/enquiries/${cv.id}/convert`, { branch_id: cv.branch_id, room_id: cv.room_id || null, status: cv.status, relation: cv.relation }); convOpen.value = false; toast.success(t('اتسجّل — كود {0}', [k.code])); router.push(`/children/${k.id}`); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
onMounted(load);
</script>
