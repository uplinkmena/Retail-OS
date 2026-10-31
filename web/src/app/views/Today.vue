<template>
  <div class="stack lg">
    <PageHeader :title="$t('اليوم')" :description="$t('كل اللي عندك النهارده في شاشة واحدة: المواعيد، الدور، ومين شغّال على إيه.')">
      <template #actions>
        <UiSelect v-if="branches.length > 1" v-model="branchId" :options="branchOptions" :aria-label="$t('الفرع')" style="max-width:200px" />
        <UiInput v-model="date" type="date" :aria-label="$t('التاريخ')" style="max-width:170px" />
        <UiButton v-if="canManage" variant="primary" icon="plus" to="/appointments?new=1">{{ $t('حجز جديد') }}</UiButton>
      </template>
    </PageHeader>

    <UiError v-if="error" @retry="load" />
    <UiSkeleton v-else-if="loading" :lines="8" />
    <template v-else-if="d">
      <div class="grid auto-4">
        <UiStat :label="$t('محجوز')" :value="fmtNum(d.totals.booked)" icon="calendar" tone="primary" />
        <UiStat :label="$t('موجودين دلوقتي')" :value="fmtNum(d.totals.here)" icon="users" :tone="d.totals.here ? 'warning' : 'neutral'" />
        <UiStat :label="$t('خلصوا')" :value="fmtNum(d.totals.done)" :hint="$t('من {0} متوقع', [fmtMoney(d.totals.expected, currency)])" tone="success" />
        <UiStat :label="$t('تحصيل النهارده')" :value="fmtMoney(d.totals.taken, currency)" :hint="$t('{0} فاتورة', [d.totals.invoices])" icon="cash" />
      </div>

      <div class="today-grid">
        <section class="panel">
          <div class="panel-head">
            <h2>{{ $t('مواعيد اليوم') }}</h2>
            <span class="caption t-3">{{ $t('{0} ميعاد', [d.appointments.length]) }}</span>
          </div>
          <div class="panel-body flush">
            <UiEmpty v-if="!d.appointments.length" icon="calendar" :title="$t('مفيش مواعيد النهارده')" :text="$t('احجز من زرار «حجز جديد»، أو استقبل اللي جاي من غير ميعاد في الدور.')" />
            <router-link v-for="a in d.appointments" :key="a.id" :to="`/appointments?open=${a.id}`" class="p-row">
              <span class="today-time num">{{ fmtTime(a.starts_at) }}</span>
              <span class="grow stack" style="gap:0">
                <strong class="sm">{{ a.customer_label }}</strong>
                <span class="caption t-3">{{ a.services }}<template v-if="a.staff_name"> · {{ a.staff_name }}</template></span>
              </span>
              <UiBadge :tone="APPT_TONE[a.status]" dot>{{ APPT_STATUS[a.status] }}</UiBadge>
              <span class="num">{{ fmtMoney(a.total, currency) }}</span>
            </router-link>
          </div>
        </section>

        <aside class="stack lg">
          <section v-if="d.queue" class="panel">
            <div class="panel-head">
              <h2>{{ $t('الدور') }}</h2>
              <UiButton v-if="canManage && d.queue.counts.waiting" size="sm" variant="primary" icon="bell" :loading="busy === 'call'" @click="callNext">{{ $t('نادِ اللي بعده') }}</UiButton>
            </div>
            <div class="panel-body flush">
              <p v-if="!d.queue.counts.waiting && !d.queue.counts.active" class="p-row caption t-3">{{ $t('مفيش حد مستني.') }}</p>
              <div v-for="t2 in d.queue.active" :key="t2.id" class="p-row">
                <span class="q-num num on">{{ t2.number }}</span>
                <span class="grow stack" style="gap:0"><strong class="sm">{{ t2.customer_label }}</strong><span class="caption t-3">{{ QUEUE_STATUS[t2.status] }}</span></span>
              </div>
              <div v-for="t2 in d.queue.waiting" :key="t2.id" class="p-row">
                <span class="q-num num">{{ t2.number }}</span>
                <span class="grow stack" style="gap:0">
                  <strong class="sm">{{ t2.customer_label }}</strong>
                  <span class="caption t-3">{{ $t('تقريبًا بعد {0} د', [t2.wait_minutes || 0]) }}</span>
                </span>
              </div>
            </div>
            <div class="panel-foot"><router-link class="caption" to="/queue">{{ $t('شاشة الدور كاملة') }}</router-link></div>
          </section>

          <section v-if="d.staff.length" class="panel">
            <div class="panel-head"><h2>{{ $t('الفريق') }}</h2></div>
            <div class="panel-body flush">
              <div v-for="p in d.staff" :key="p.id" class="p-row">
                <span class="grow"><strong class="sm">{{ p.name }}</strong><br><span class="caption t-3">{{ p.here ? $t('{0} على الكرسي · {1} محجوز · {2} خلص', [p.here, p.booked, p.done]) : $t('{0} محجوز · {1} خلص', [p.booked, p.done]) }}</span></span>
                <span class="num">{{ fmtMoney(p.taken, currency) }}</span>
              </div>
            </div>
          </section>
        </aside>
      </div>
    </template>
  </div>
</template>
<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiBadge, UiButton, UiEmpty, UiError, UiInput, UiSelect, UiSkeleton, UiStat, fmtMoney, fmtNum, fmtTime, toast } from '../../ui';
import { api, errText, qs as query } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { APPT_STATUS, APPT_TONE, QUEUE_STATUS } from '../services';

const d = ref<any>(null); const loading = ref(true); const error = ref(false); const busy = ref('');
const branches = ref<any[]>([]); const branchId = ref(''); const date = ref('');

const currency = computed(() => me.value?.tenant.currency || 'EGP');
const canManage = computed(() => can('appointment.manage'));
const branchOptions = computed(() => branches.value.map((b: any) => ({ value: b.id, label: b.name })));

async function load() {
  if (!branchId.value) return;
  loading.value = true; error.value = false;
  try { d.value = await api.get('/api/v1/day' + query({ branch_id: branchId.value, date: date.value || undefined })); date.value = d.value.date; }
  catch { error.value = true; } finally { loading.value = false; }
}
async function callNext() {
  busy.value = 'call';
  try { const t2 = await api.post('/api/v1/queue/call', { branch_id: branchId.value }); toast.success(t('نادينا رقم {0} — {1}', [t2.number, t2.customer_label])); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function boot() {
  try {
    const meta = await api.get('/api/v1/services/meta');
    branches.value = meta.branches; branchId.value = meta.branches[0]?.id || '';
    await load();
  } catch { error.value = true; loading.value = false; }
}
watch([branchId, date], load);
boot();
</script>
<style>
.today-grid{display:grid;gap:16px;grid-template-columns:minmax(0,1fr) 320px;align-items:start}
.today-time{min-width:54px;font-weight:600}
.q-num{min-width:34px;height:34px;display:inline-flex;align-items:center;justify-content:center;border-radius:var(--r-pill);border:1px solid var(--line-strong);font-weight:600}
.q-num.on{background:var(--brand);border-color:var(--brand);color:var(--brand-ink)}
@media (max-width:900px){.today-grid{grid-template-columns:minmax(0,1fr)}}
</style>
