<template>
  <div class="stack lg">
    <PageHeader :title="$t('الحضور النهارده')" :description="d ? $t('{0} · {1} موظف', [fmtDay(d.day), d.counts.total]) : $t('مين جه، ومين اتأخر، ومين لسه.')">
      <template #actions>
        <UiButton v-if="can('hr.clock')" variant="secondary" icon="laptop" to="/hr/clock">{{ $t('افتح شاشة الحضور') }}</UiButton>
        <UiButton v-if="can('hr.manage')" variant="primary" icon="plus" to="/hr/staff?new=1">{{ $t('موظف جديد') }}</UiButton>
      </template>
    </PageHeader>

    <UiSkeleton v-if="!d" :lines="8" />
    <template v-else>
      <UiEmpty v-if="!d.counts.total" icon="users" :title="$t('لسه مفيش موظفين')" :text="$t('ضيف الموظفين، وكل واحد ياخد رقم سري يسجّل بيه حضوره من شاشة المحل أو من موبايله.')">
        <UiButton v-if="can('hr.manage')" variant="primary" icon="plus" to="/hr/staff?new=1">{{ $t('ضيف أول موظف') }}</UiButton>
      </UiEmpty>
      <template v-else>
        <div class="grid auto-4">
          <UiStat :label="$t('موجودين')" :value="d.counts.in" icon="check" tone="success" />
          <UiStat :label="$t('اتأخروا النهارده')" :value="d.counts.late" icon="clock" tone="warning" />
          <UiStat :label="$t('غايبين')" :value="d.counts.absent" icon="alert" tone="danger" :hint="d.counts.not_yet ? $t('و{0} لسه ميعادهم مجاش', [d.counts.not_yet]) : undefined" />
          <UiStat :label="$t('إجازة أو راحة')" :value="d.counts.leave + d.counts.off" icon="calendar" tone="neutral" />
        </div>

        <UiAlert v-if="d.pending_leaves" tone="info">
          <span class="row between wrap" style="width:100%">{{ $t('{0} طلب إجازة مستني ردك', [d.pending_leaves]) }}<UiButton size="sm" variant="secondary" to="/hr/leaves?status=pending">{{ $t('شوف الطلبات') }}</UiButton></span>
        </UiAlert>
        <UiAlert v-if="d.flags" tone="warning">
          <span class="row between wrap" style="width:100%">{{ $t('{0} بصمة محتاجة مراجعة (من غير صورة أو اتكتبت بالإيد)', [d.flags]) }}<UiButton size="sm" variant="secondary" to="/hr/attendance?flagged=1">{{ $t('راجعها') }}</UiButton></span>
        </UiAlert>

        <div class="row between wrap">
          <UiTabs v-model="tab" :tabs="tabs" />
          <UiSelect v-if="branchOptions.length > 1" v-model="branch" :options="[{ value: '', label: $t('كل الفروع') }, ...branchOptions]" style="max-width:220px" :aria-label="$t('الفرع')" />
        </div>

        <div class="hr-board">
          <RouterLink v-for="p in shown" :key="p.id" :to="`/hr/staff/${p.id}`" class="hr-person">
            <span class="hr-av"><img v-if="p.photo" :src="p.photo.sm" alt="" /><template v-else>{{ initials(p.name) }}</template><span class="hr-av-dot" :class="p.day?.status"></span></span>
            <span class="hr-person-main">
              <strong>{{ p.name }}</strong>
              <span class="hr-person-line">
                <UiBadge :tone="HR_TONE[p.day?.status] || 'neutral'">{{ HR_STATUS[p.day?.status] || '—' }}</UiBadge>
                <span v-if="p.day?.first_in_hm">{{ $t('حضر {0}', [time12(p.day.first_in_hm)]) }}</span>
                <span v-if="p.day?.late_min" class="hr-late">{{ $t('متأخر {0}', [fmtMinutes(p.day.late_min)]) }}</span>
                <span v-if="!p.day?.first_in_hm && ['absent', 'not_yet'].includes(p.day?.status)">{{ $t('ميعاده {0}', [time12(p.shift_start)]) }}</span>
                <span v-if="p.day?.last_out_hm && p.day?.status !== 'in' && p.day?.status !== 'late_in'">{{ $t('مشي {0}', [time12(p.day.last_out_hm)]) }}</span>
              </span>
            </span>
            <span v-if="p.day?.last_punch?.photo" class="hr-shot" :title="$t('صورة آخر بصمة')"><img :src="p.day.last_punch.photo.sm" :alt="$t('صورة آخر بصمة')" loading="lazy" /></span>
          </RouterLink>
        </div>
        <UiEmpty v-if="!shown.length" icon="users" :title="$t('مفيش حد هنا')" />
        <p class="caption t-3">{{ $t('الحالة بتتحدّث لوحدها كل دقيقة.') }} <RouterLink to="/hr/attendance">{{ $t('كل البصمات بالصور') }}</RouterLink></p>
      </template>
    </template>
  </div>
</template>
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiAlert, UiBadge, UiButton, UiEmpty, UiSelect, UiSkeleton, UiStat, UiTabs, fmtDate } from '../../ui';
import { api, qs } from '../../api';
import { can } from '../session';
import { t } from '../../i18n';
import { HR_STATUS, HR_TONE, fmtMinutes, initials, time12, useHrBranches } from '../hr';
import '../hr.css';

/** Today at a glance: who is in, who is late, who has not come, who is off — each with their last punch's photo. */
const d = ref<any>(null); const tab = ref('all'); const branch = ref('');
const { branchOptions } = useHrBranches();
const GROUPS: Record<string, string[]> = { in: ['in', 'late_in'], late: [], absent: ['absent', 'not_yet'], out: ['out', 'missing_out', 'off_worked'], off: ['off', 'holiday', 'leave'] };
const tabs = computed(() => d.value ? [
  { key: 'all', label: t('الكل'), count: d.value.people.length },
  { key: 'in', label: t('موجودين'), count: d.value.counts.in },
  { key: 'late', label: t('اتأخروا'), count: d.value.counts.late },
  { key: 'absent', label: t('لسه مجوش'), count: d.value.counts.absent + d.value.counts.not_yet },
  { key: 'out', label: t('مشيوا'), count: d.value.counts.out },
  { key: 'off', label: t('إجازة وراحة'), count: d.value.counts.leave + d.value.counts.off },
] : []);
const shown = computed(() => (d.value?.people || []).filter((p: any) => tab.value === 'all' || (tab.value === 'late' ? p.day?.late_min > 0 : GROUPS[tab.value].includes(p.day?.status))));
const fmtDay = (x: string) => fmtDate(x);
async function load() { try { d.value = await api.get('/api/v1/hr/board' + qs({ branch_id: branch.value || undefined })); } catch { /* the next tick tries again */ } }
let timer: any = null;
watch(branch, load);
onMounted(() => { load(); timer = setInterval(load, 60000); });
onBeforeUnmount(() => clearInterval(timer));
</script>
<style>
.hr-late{color:var(--warn-text,#8a4b00);font-weight:600}
</style>
