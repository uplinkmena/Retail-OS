<template>
  <div class="stack lg">
    <PageHeader :title="$t('الموظفين')" :description="$t('كل موظف ليه رقم سري يسجّل بيه حضوره وانصرافه. الموظف مش لازم يبقى ليه حساب على البرنامج.')">
      <template #actions><UiButton v-if="can('hr.manage')" variant="primary" icon="plus" @click="openNew">{{ $t('موظف جديد') }}</UiButton></template>
    </PageHeader>
    <section class="panel">
      <UiTabs v-model="status" :tabs="[{ key: 'active', label: $t('شغالين') }, { key: 'left', label: $t('سابوا الشغل') }]" />
      <div class="panel-body row wrap">
        <UiInput v-model="q" icon="search" :placeholder="$t('الاسم أو الكود أو الموبايل أو الوظيفة')" style="max-width:320px" @enter="reload" />
        <UiSelect v-if="branchOptions.length > 1" v-model="branch" :options="[{ value: '', label: $t('كل الفروع') }, ...branchOptions]" style="max-width:220px" :aria-label="$t('الفرع')" />
      </div>
      <div class="panel-body flush">
        <UiTable :columns="columns" :rows="items" :loading="loading" row-key="id" clickable @row-click="(r: any) => router.push(`/hr/staff/${r.id}`)">
          <template #cell-name="{ row }">
            <span class="row" style="gap:10px"><span class="hr-av sm"><img v-if="row.photo" :src="row.photo.sm" alt="" /><template v-else>{{ initials(row.name) }}</template></span>
              <span class="stack" style="gap:0"><strong class="sm">{{ row.name }}</strong><span class="caption t-3"><span class="mono ltr">{{ row.code }}</span>{{ row.job ? ` · ${row.job}` : '' }}</span></span></span>
          </template>
          <template #cell-shift="{ row }"><span class="sm">{{ shiftText(row) }}</span><br><span class="caption t-3">{{ $t('راحة: {0}', [daysOffText(row.days_off)]) }}</span></template>
          <template #cell-ready="{ row }">
            <span class="row wrap" style="gap:4px">
              <UiBadge :tone="row.has_pin ? 'success' : 'warning'" dot>{{ row.has_pin ? $t('ليه رقم سري') : $t('مالوش رقم سري') }}</UiBadge>
              <UiBadge v-if="row.has_link" tone="info">{{ $t('معاه لينك الموبايل') }}</UiBadge>
            </span>
          </template>
          <template #cell-salary="{ row }"><span class="num sm">{{ row.salary != null ? fmtMoney(row.salary, cur) + (row.pay_type === 'daily' ? ' / ' + $t('يوم') : '') : '—' }}</span></template>
          <template #empty><UiEmpty icon="users" :title="status === 'left' ? $t('مفيش حد ساب الشغل') : $t('لسه مفيش موظفين')" :text="status === 'left' ? '' : $t('ضيف أول موظف، وبعدها اعمله رقم سري.')" /></template>
        </UiTable>
      </div>
      <div class="panel-foot"><span class="caption t-3">{{ $t('{0} موظف', [total]) }}</span></div>
    </section>

    <UiModal :open="adding" :title="$t('موظف جديد')" size="lg" @close="adding = false">
      <HrEmployeeForm :f="f" :branch-options="branchOptions" :pay="can('hr.pay')" :shop-grace="10" />
      <template #footer>
        <UiButton variant="primary" icon="check" :loading="busy" :disabled="!f.name.trim() || !f.branch_id" @click="save">{{ $t('سجّل الموظف') }}</UiButton>
        <UiButton variant="ghost" @click="adding = false">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiBadge, UiButton, UiEmpty, UiInput, UiModal, UiSelect, UiTable, UiTabs, fmtMoney, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { daysOffText, initials, shiftText, useHrBranches } from '../hr';
import HrEmployeeForm from '../components/HrEmployeeForm.vue';
import '../hr.css';

/** Everyone on the staff list: who has a PIN and a phone link, their shift and days off; adding someone new. */
const router = useRouter(); const route = useRoute();
const { branchOptions, ready } = useHrBranches();
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const items = ref<any[]>([]); const total = ref(0); const loading = ref(false);
const q = ref(''); const status = ref('active'); const branch = ref('');
const columns = computed(() => [
  { key: 'name', label: t('الموظف') }, { key: 'branch_name', label: t('الفرع') }, { key: 'shift', label: t('المواعيد') }, { key: 'ready', label: t('الحضور') },
  ...(can('hr.pay') ? [{ key: 'salary', label: t('المرتب'), num: true }] : []),
]);
async function reload() {
  loading.value = true;
  try { const r = await api.get('/api/v1/hr/employees' + qs({ q: q.value || undefined, status: status.value, branch_id: branch.value || undefined, limit: 200 })); items.value = r.items; total.value = r.total; }
  catch (e) { toast.error(errText(e)); } finally { loading.value = false; }
}
const blank = () => ({ name: '', phone: '', job: '', branch_id: '', national_id: '', hired_on: '', shift_start: '09:00', shift_end: '17:00', grace_minutes: null as any, annual_leave: 21,
  days_off: [5], pay_type: 'monthly', salary: null as any, phone_punch: true, zk_user: '', note: '' });
const f = reactive<any>(blank()); const adding = ref(false); const busy = ref(false);
async function openNew() { await ready(); Object.assign(f, blank(), { branch_id: branchOptions.value[0]?.value || '' }); adding.value = true; }
async function save() {
  busy.value = true;
  try {
    const body: any = { name: f.name.trim(), phone: f.phone || null, job: f.job || null, branch_id: f.branch_id, national_id: f.national_id || null, hired_on: f.hired_on || null,
      shift_start: f.shift_start, shift_end: f.shift_end, grace_minutes: f.grace_minutes === '' || f.grace_minutes == null ? null : Number(f.grace_minutes), annual_leave: Number(f.annual_leave) || 0,
      days_off: [...f.days_off].sort(), phone_punch: f.phone_punch, zk_user: f.zk_user || null, note: f.note || null };
    if (can('hr.pay')) { body.pay_type = f.pay_type; if (f.salary !== '' && f.salary != null) body.salary = Number(f.salary); }
    const e = await api.post('/api/v1/hr/employees', body);
    toast.success(t('{0} اتسجل', [e.name])); adding.value = false;
    router.push(`/hr/staff/${e.id}?pin=1`);
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
watch([status, branch], reload);
onMounted(async () => { await reload(); if (route.query.new && can('hr.manage')) openNew(); });
</script>
