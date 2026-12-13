<template>
  <div class="stack lg">
    <UiSkeleton v-if="!v" :lines="8" />
    <template v-else>
      <PageHeader :title="$t('جرد {0}', [v.count.code])" :description="[v.count.branch_name, fmtDate(v.count.created_at, true), v.count.by_label].filter(Boolean).join(' · ')">
        <template #status><UiBadge :tone="TONE[v.count.status]" dot>{{ UG_COUNT_STATUS[v.count.status] }}</UiBadge></template>
        <template #actions>
          <UiButton variant="ghost" icon="close" to="/used/counts">{{ $t('رجوع') }}</UiButton>
          <UiButton v-if="['open', 'submitted'].includes(v.count.status)" variant="ghost" icon="ban" @click="cancel">{{ $t('الغي الجرد') }}</UiButton>
          <UiButton v-if="v.count.status === 'open' && can('used.count')" variant="primary" icon="check" @click="submit">{{ $t('خلصت العد') }}</UiButton>
          <UiButton v-if="v.count.status === 'submitted' && can('used.approve')" variant="primary" icon="check" @click="approve">{{ $t('اعتمد الجرد') }}</UiButton>
        </template>
      </PageHeader>

      <section v-if="v.count.status === 'open' && can('used.count')" class="panel">
        <div class="panel-body stack">
          <label class="ug-scan" data-scan>
            <UiIcon name="barcode" :size="22" />
            <input ref="box" v-model="code" type="text" dir="ltr" autocomplete="off" :aria-label="$t('امسح الجهاز')" :placeholder="$t('امسح ملصق الجهاز أو الـ IMEI…')" @keydown.enter.prevent="scan" />
          </label>
          <p v-if="last" class="sm" :class="last.kind === 'found' ? 'ug-in' : 'ug-out'" aria-live="polite">
            <strong>{{ UG_SCAN[last.kind] }}</strong><template v-if="last.device"> · {{ deviceName(last.device) }} <span class="mono ltr">{{ last.device.code }}</span></template><template v-else> · <span class="mono ltr">{{ last.raw }}</span></template>
          </p>
        </div>
      </section>

      <div class="grid auto-4">
        <UiStat :label="$t('المفروض يكون على الرف')" :value="fmtNum(v.totals.expected)" icon="phone" />
        <UiStat :label="$t('لقيناه')" :value="fmtNum(v.totals.found)" icon="check" tone="success" />
        <UiStat :label="$t('ناقص')" :value="fmtNum(v.totals.missing)" icon="alert" :tone="v.totals.missing ? 'danger' : 'neutral'" :hint="v.totals.missing_value != null && v.totals.missing ? $t('تكلفتهم {0}', [fmtMoney(v.totals.missing_value, cur)]) : undefined" />
        <UiStat :label="$t('زيادة أو مش مظبوط')" :value="fmtNum(v.totals.wrong_branch + v.totals.not_in_shop + v.totals.unknown)" icon="info" :tone="v.totals.wrong_branch + v.totals.not_in_shop + v.totals.unknown ? 'warning' : 'neutral'" :hint="v.totals.duplicate ? $t('{0} مسحة مكررة', [v.totals.duplicate]) : undefined" />
      </div>

      <UiAlert v-if="v.count.status === 'submitted'" tone="warning" :title="$t('اللي هيحصل لما الجرد يتعمد')">
        {{ $t('{0} جهاز ناقص هيتشطبوا «عجز جرد»، و{1} جهاز لقيناهم هنا وهما متسجلين في فرع تاني هيتنقلوا للفرع ده. الباقي بيتسجل في الجرد بس.', [v.totals.missing, v.totals.wrong_branch]) }}
      </UiAlert>
      <UiAlert v-if="v.count.status === 'approved'" tone="success" :title="$t('اتعمد {0} · {1}', [fmtDate(v.count.approved_at, true), v.count.approved_by])">
        {{ $t('اتشطب {0} جهاز واتنقل {1}.', [(v.count.result.written_off || []).length, (v.count.result.moved || []).length]) }}
      </UiAlert>

      <section class="panel">
        <UiTabs v-model="tab" :tabs="tabs" />
        <div class="panel-body flush">
          <UiTable v-if="tab !== 'odd'" :columns="devCols" :rows="tab === 'missing' ? v.missing : tab === 'found' ? v.found : v.left" row-key="id" clickable @row-click="(r: any) => router.push(`/used/devices/${r.id}`)">
            <template #cell-device="{ row }"><span class="stack" style="gap:0"><strong class="sm">{{ deviceName(row) }}</strong><span class="caption t-3"><span class="mono ltr">{{ row.code }}</span> · <span class="mono ltr">{{ row.imei1 || row.serial || '—' }}</span></span></span></template>
            <template #cell-status="{ row }"><span class="sm">{{ UG_STATUS[row.status] }}</span></template>
            <template #cell-total_cost="{ row }"><span class="num sm">{{ row.total_cost != null ? fmtDec(row.total_cost) : '—' }}</span></template>
            <template #empty><UiEmpty icon="check" :title="$t('مفيش هنا حاجة')" /></template>
          </UiTable>
          <UiTable v-else :columns="scanCols" :rows="v.scans" row-key="id">
            <template #cell-kind="{ row }"><UiBadge :tone="row.kind === 'duplicate' ? 'neutral' : 'warning'">{{ UG_SCAN[row.kind] }}</UiBadge></template>
            <template #cell-what="{ row }"><span class="sm">{{ row.code ? `${row.brand} ${row.model} · ${row.code}` : row.raw }}</span><span v-if="row.branch_name && row.kind === 'wrong_branch'" class="caption t-3"> · {{ row.branch_name }}</span><span v-if="row.kind === 'not_in_shop'" class="caption t-3"> · {{ UG_STATUS[row.status] }}</span></template>
            <template #cell-created_at="{ row }"><span class="sm">{{ fmtDate(row.created_at, true) }}</span></template>
            <template #empty><UiEmpty icon="check" :title="$t('كل اللي اتمسح في مكانه')" /></template>
          </UiTable>
        </div>
      </section>
    </template>
  </div>
</template>
<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiAlert, UiBadge, UiButton, UiEmpty, UiIcon, UiSkeleton, UiStat, UiTable, UiTabs, confirm, fmtDate, fmtDec, fmtMoney, fmtNum, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { UG_COUNT_STATUS, UG_SCAN, UG_STATUS, deviceName } from '../used';
import '../used.css';

/** One stocktake: scan every device on the shelf; the counter closes it, someone who may approves it, and only then the books move. */
const route = useRoute(); const router = useRouter();
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const v = ref<any>(null); const code = ref(''); const box = ref<HTMLInputElement | null>(null); const last = ref<any>(null);
const tab = ref('missing');
const TONE: Record<string, any> = { open: 'primary', submitted: 'warning', approved: 'success', cancelled: 'neutral' };
const tabs = computed(() => v.value ? [
  { key: 'missing', label: t('ناقص'), count: v.value.totals.missing }, { key: 'found', label: t('لقيناه'), count: v.value.totals.found },
  { key: 'odd', label: t('زيادة ومكرر'), count: v.value.scans.length }, ...(v.value.totals.left ? [{ key: 'left', label: t('خرج وقت الجرد'), count: v.value.totals.left }] : []),
] : []);
const devCols = computed(() => [{ key: 'device', label: t('الجهاز') }, { key: 'status', label: t('الموقف'), width: '140px' }, ...(can('used.profit') ? [{ key: 'total_cost', label: t('التكلفة'), num: true, align: 'end' as const, width: '120px' }] : [])]);
const scanCols = computed(() => [{ key: 'kind', label: t('النتيجة'), width: '220px' }, { key: 'what', label: t('اللي اتمسح') }, { key: 'created_at', label: t('الوقت'), width: '160px' }]);
async function load() { try { v.value = await api.get(`/api/v1/used/counts/${route.params.id}`); } catch (e) { toast.error(errText(e)); } }
async function scan() {
  const c = code.value.trim(); code.value = '';
  if (!c) return;
  try { const r = await api.post(`/api/v1/used/counts/${route.params.id}/scan`, { code: c }); last.value = { ...r, raw: c }; await load(); }
  catch (e) { toast.error(errText(e)); }
  nextTick(() => box.value?.focus());
}
async function submit() {
  if (!(await confirm({ title: t('خلصت العد؟'), message: t('مش هتقدر تمسح تاني بعد كده. اللي معاه صلاحية الاعتماد هيراجع ويعتمد.'), confirmLabel: t('خلصت') }))) return;
  try { await api.post(`/api/v1/used/counts/${route.params.id}/submit`, {}); await load(); } catch (e) { toast.error(errText(e)); }
}
async function approve() {
  if (!(await confirm({ title: t('اعتماد الجرد'), message: t('{0} جهاز هيتشطبوا و{1} هيتنقلوا للفرع ده. الخطوة دي مبترجعش.', [v.value.totals.missing, v.value.totals.wrong_branch]), confirmLabel: t('اعتمد'), danger: true }))) return;
  try { await api.post(`/api/v1/used/counts/${route.params.id}/approve`, {}); toast.success(t('الجرد اتعمد')); await load(); } catch (e) { toast.error(errText(e)); }
}
async function cancel() {
  if (!(await confirm({ title: t('إلغاء الجرد'), message: t('الجرد هيتقفل من غير ما حاجة تتغير في الدفاتر.'), confirmLabel: t('الغيه'), danger: true }))) return;
  try { await api.post(`/api/v1/used/counts/${route.params.id}/cancel`, {}); await load(); } catch (e) { toast.error(errText(e)); }
}
onMounted(async () => { await load(); nextTick(() => box.value?.focus()); });
</script>
