<template>
  <div class="stack lg">
    <PageHeader :title="$t('المرتبات')" :description="$t('احسب الشهر من الحضور والسلف والمكافآت، راجعه، اقفله، واصرف وابعت القسيمة لكل موظف على واتساب.')">
      <template #actions>
        <template v-if="!run || run.status === 'draft'">
          <UiButton variant="secondary" icon="refresh" :loading="busy === 'draft'" @click="draft">{{ run ? $t('احسبه تاني') : $t('احسب الشهر') }}</UiButton>
          <UiButton v-if="run" variant="primary" icon="lock" :loading="busy === 'approve'" @click="approve">{{ $t('اقفل الشهر') }}</UiButton>
        </template>
        <template v-else>
          <UiButton variant="primary" icon="whatsapp" :loading="busy === 'send'" :disabled="!unsent.length" @click="send(unsent.map((s) => s.id))">{{ $t('ابعت القسايم ({0})', [unsent.length]) }}</UiButton>
          <UiButton v-if="!slips.some((s) => s.paid_at)" variant="ghost" icon="refresh" @click="reopen">{{ $t('افتح الشهر تاني') }}</UiButton>
        </template>
      </template>
    </PageHeader>

    <div class="row between wrap">
      <span class="row" style="gap:6px">
        <UiButton size="sm" variant="ghost" icon="chevron" :aria-label="$t('الشهر اللي فات')" style="transform:scaleX(-1)" @click="shift(-1)" />
        <strong>{{ monthLabel }}</strong>
        <UiButton size="sm" variant="ghost" icon="chevron" :aria-label="$t('الشهر اللي بعده')" :disabled="month >= thisMonth" @click="shift(1)" />
        <UiBadge v-if="run" :tone="run.status === 'approved' ? 'success' : 'warning'" dot>{{ run.status === 'approved' ? $t('مقفول {0}', [run.approved_by || '']) : $t('مسودة — لسه ممكن يتغير') }}</UiBadge>
      </span>
      <RouterLink to="/hr/settings#pay" class="caption">{{ $t('قواعد الحساب') }}</RouterLink>
    </div>

    <UiSkeleton v-if="!d" :lines="6" />
    <template v-else>
      <UiEmpty v-if="!run" icon="cash" :title="$t('الشهر ده لسه ما اتحسبش')" :text="$t('«احسب الشهر» بيجمع الحضور والغياب والتأخير والإجازات والسلف والمكافآت لكل موظف. تقدر تحسبه أكتر من مرة قبل ما تقفله.')">
        <UiButton variant="primary" icon="refresh" :loading="busy === 'draft'" @click="draft">{{ $t('احسب الشهر') }}</UiButton>
      </UiEmpty>
      <template v-else>
        <div class="grid auto-4">
          <UiStat :label="$t('صافي المرتبات')" :value="fmtMoney(run.total_net, cur)" icon="cash" tone="primary" />
          <UiStat :label="$t('موظفين')" :value="slips.length" icon="users" />
          <UiStat :label="$t('اتصرف')" :value="`${slips.filter((s) => s.paid_at).length} / ${slips.length}`" icon="check" tone="success" />
          <UiStat :label="$t('اتبعتت قسايمهم')" :value="`${slips.filter((s) => s.sent_at).length} / ${slips.length}`" icon="whatsapp" tone="neutral" />
        </div>
        <section class="panel">
          <div class="panel-body flush" style="overflow-x:auto">
            <table class="hr-month">
              <thead><tr><th>{{ $t('الموظف') }}</th><th>{{ $t('حضر / غاب') }}</th><th>{{ $t('تأخير') }}</th><th>{{ $t('الأساسي') }}</th><th>{{ $t('إضافات') }}</th><th>{{ $t('خصومات') }}</th><th>{{ $t('سلف') }}</th><th>{{ $t('الصافي') }}</th><th></th></tr></thead>
              <tbody>
                <tr v-for="s in slips" :key="s.id">
                  <td><button type="button" class="hr-link" @click="open(s)"><strong class="sm">{{ s.name }}</strong></button><br><span class="caption t-3">{{ s.job || '' }}</span></td>
                  <td class="num">{{ s.present_days }} / <span :class="{ 'ug-out': s.absent_days }">{{ s.absent_days }}</span></td>
                  <td>{{ s.late_min ? fmtMinutes(s.late_min) : '—' }}</td>
                  <td class="num">{{ fmtDec(s.base) }}</td>
                  <td class="num ug-in">{{ plus(s) ? '+' + fmtDec(plus(s)) : '—' }}</td>
                  <td class="num ug-out">{{ minus(s) ? '−' + fmtDec(minus(s)) : '—' }}</td>
                  <td class="num">{{ s.advance_deduct ? '−' + fmtDec(s.advance_deduct) : '—' }}</td>
                  <td class="num"><strong>{{ fmtDec(s.net) }}</strong></td>
                  <td>
                    <span class="row" style="gap:4px;justify-content:flex-end">
                      <UiBadge v-if="s.paid_at" tone="success">{{ $t('اتصرف') }}</UiBadge>
                      <UiButton v-else-if="run.status === 'approved'" size="sm" variant="secondary" icon="cash" @click="openPay(s)">{{ $t('اصرف') }}</UiButton>
                      <UiBadge v-if="s.sent_at" tone="info">{{ $t('اتبعتت') }}</UiBadge>
                      <UiButton v-else-if="run.status === 'approved'" size="sm" variant="ghost" icon="whatsapp" :aria-label="$t('ابعت القسيمة لـ {0}', [s.name])" @click="send([s.id])" />
                    </span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      </template>

      <!-- bonuses and penalties -->
      <section class="panel">
        <div class="panel-head"><h2>{{ $t('مكافآت وجزاءات الشهر') }}</h2></div>
        <div class="panel-body stack">
          <div v-if="run?.status !== 'approved'" class="row wrap" style="align-items:flex-end">
            <UiSelect v-model="adj.employee_id" :options="people" style="max-width:200px" :aria-label="$t('الموظف')" :placeholder="$t('الموظف')" />
            <UiSelect v-model="adj.kind" :options="[{ value: 'bonus', label: $t('مكافأة') }, { value: 'penalty', label: $t('جزاء') }]" style="max-width:140px" :aria-label="$t('النوع')" />
            <UiInput v-model.number="adj.amount" type="number" min="1" inputmode="decimal" style="max-width:130px" :aria-label="$t('المبلغ')" :placeholder="$t('المبلغ')" />
            <UiInput v-model="adj.reason" style="max-width:240px" :aria-label="$t('السبب')" :placeholder="$t('السبب: مبيعات، تأخير تسليم …')" />
            <UiButton size="sm" variant="secondary" icon="plus" :disabled="!adj.employee_id || !(Number(adj.amount) > 0) || adj.reason.trim().length < 2" @click="addAdj">{{ $t('ضيف') }}</UiButton>
          </div>
          <div v-for="a in adjs" :key="a.id" class="p-row" style="align-items:center">
            <span class="grow"><strong class="sm">{{ a.name }}</strong> · <span :class="a.kind === 'bonus' ? 'ug-in' : 'ug-out'">{{ a.kind === 'bonus' ? $t('مكافأة') : $t('جزاء') }} {{ fmtMoney(a.amount, cur) }}</span> <span class="caption t-3">· {{ a.reason }}</span></span>
            <UiButton v-if="!a.payslip_id && run?.status !== 'approved'" size="sm" variant="ghost" icon="trash" :aria-label="$t('شيلها')" @click="dropAdj(a)" />
          </div>
          <p v-if="!adjs.length" class="caption t-3">{{ $t('مفيش مكافآت أو جزاءات الشهر ده.') }}</p>
          <p v-if="run?.status === 'draft' && adjs.length" class="caption t-3">{{ $t('اضغط «احسبه تاني» عشان تدخل في الحساب.') }}</p>
        </div>
      </section>
    </template>

    <!-- one payslip -->
    <UiDrawer :open="!!one" :title="one ? one.name : ''" :subtitle="monthLabel" width="520px" @close="one = null">
      <div v-if="one" class="stack lg">
        <pre class="hr-slip">{{ one.details }}</pre>
        <div class="ug-line total"><span>{{ $t('الصافي') }}</span><strong class="num">{{ fmtMoney(one.net, cur) }}</strong></div>
        <span class="row wrap">
          <UiButton variant="secondary" icon="printer" :to="`/hr/payslips/${one.id}/print`">{{ $t('اطبع القسيمة') }}</UiButton>
          <UiButton v-if="run?.status === 'approved'" variant="ghost" icon="whatsapp" @click="send([one.id], true)">{{ one.sent_at ? $t('ابعتها تاني') : $t('ابعتها') }}</UiButton>
        </span>
        <p class="caption t-3">{{ $t('اليوم = {0}، الدقيقة = {1}', [fmtDec(one.day_rate), one.minute_rate.toFixed(3)]) }}</p>
      </div>
    </UiDrawer>

    <UiModal :open="!!paying" :title="$t('اصرف مرتب {0}', [paying?.name || ''])" size="sm" @close="paying = null">
      <div v-if="paying" class="stack">
        <div class="ug-line total"><span>{{ $t('الصافي') }}</span><strong class="num">{{ fmtMoney(paying.net, cur) }}</strong></div>
        <UiField :label="$t('الفلوس طالعة منين')" v-slot="x"><UiSelect :id="x.id" v-model="payFrom" :options="[{ value: 'drawer', label: $t('من درج الوردية بتاعتي') }, { value: 'outside', label: $t('من بره الدرج (جيبي، تحويل)') }]" /></UiField>
        <UiAlert v-if="payFrom === 'drawer' && !shiftNow" tone="warning">{{ $t('مفيش وردية مفتوحة باسمك. افتح الوردية من الكاشير الأول، أو اختار «من بره الدرج».') }}</UiAlert>
      </div>
      <template #footer>
        <UiButton variant="primary" icon="check" :loading="busy === 'pay'" :disabled="payFrom === 'drawer' && !shiftNow" @click="pay">{{ $t('اتصرف') }}</UiButton>
        <UiButton variant="ghost" @click="paying = null">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiAlert, UiBadge, UiButton, UiDrawer, UiEmpty, UiField, UiInput, UiModal, UiSelect, UiSkeleton, UiStat, confirm, fmtDec, fmtMoney, storeDay, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { me } from '../session';
import { t } from '../../i18n';
import { fmtMinutes } from '../hr';
import '../hr.css';
import '../used.css';

/** A month's payroll: worked out from attendance, closed, paid, and each payslip sent to the employee's WhatsApp. */
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
const thisMonth = computed(() => storeDay(tz.value).slice(0, 7));
const month = ref(''); const d = ref<any>(null); const busy = ref(''); const adjs = ref<any[]>([]);
const run = computed(() => d.value?.run); const slips = computed<any[]>(() => d.value?.slips || []);
const unsent = computed(() => slips.value.filter((s) => !s.sent_at));
const monthLabel = computed(() => month.value ? new Date(`${month.value}-15T00:00:00Z`).toLocaleDateString('ar-EG-u-nu-latn', { month: 'long', year: 'numeric', timeZone: 'UTC' }) : '');
const plus = (s: any) => Math.round((s.overtime_pay + s.bonuses) * 100) / 100;
const minus = (s: any) => Math.round((s.absence_deduct + s.unpaid_deduct + s.late_deduct + s.penalties) * 100) / 100;
const people = ref<{ value: string; label: string }[]>([]);
function shift(n: number) { const [y, mo] = month.value.split('-').map(Number); month.value = new Date(Date.UTC(y, mo - 1 + n, 1)).toISOString().slice(0, 7); }
async function load() {
  d.value = null;
  try { d.value = await api.get('/api/v1/hr/payroll' + qs({ month: month.value })); adjs.value = (await api.get('/api/v1/hr/adjustments' + qs({ month: month.value }))).items; }
  catch (e) { toast.error(errText(e)); }
}
async function draft() { busy.value = 'draft'; try { await api.post('/api/v1/hr/payroll/draft', { month: month.value }); toast.success(t('الشهر اتحسب')); await load(); } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; } }
async function approve() {
  const ok = await confirm({ title: t('تقفل {0}؟', [monthLabel.value]), message: t('هيتحسب تاني بآخر حضور، وأقساط السلف هتتخصم، والمكافآت والجزاءات هتتربط بالشهر. بعد كده تقدر تصرف وتبعت القسايم.'), confirmLabel: t('اقفل الشهر') });
  if (!ok) return;
  busy.value = 'approve'; try { await api.post(`/api/v1/hr/payroll/${run.value.id}/approve`, {}); toast.success(t('الشهر اتقفل')); await load(); } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function reopen() {
  const ok = await confirm({ title: t('تفتح الشهر تاني؟'), message: t('أقساط السلف هترجع زي ما كانت لحد ما تقفله تاني.'), confirmLabel: t('افتحه'), danger: true });
  if (!ok) return;
  try { await api.post(`/api/v1/hr/payroll/${run.value.id}/reopen`, {}); await load(); } catch (e) { toast.error(errText(e)); }
}
async function send(ids: string[], again = false) {
  busy.value = 'send';
  try {
    const r = await api.post('/api/v1/hr/payslips/send', { ids, again });
    const bad = r.results.filter((x: any) => !x.ok);
    if (r.sent) toast.success(t('اتبعت {0} قسيمة على واتساب', [r.sent]));
    if (bad.length) toast.error(t('مااتبعتش لـ: {0}', [bad.map((x: any) => `${x.name} (${REASON[x.reason] || x.reason})`).join('، ')]));
    await load();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
const REASON: Record<string, string> = { no_phone: t('مالوش موبايل'), already_sent: t('اتبعتت قبل كده'), not_connected: t('واتساب المحل مش متوصل'), module_off: t('واتساب مقفول'), no_template: t('رسالة القسيمة مش موجودة'), template_off: t('رسالة القسيمة مقفولة'), not_closed: t('الشهر مش مقفول') };
const one = ref<any>(null);
async function open(s: any) { try { one.value = await api.get(`/api/v1/hr/payslips/${s.id}`); } catch (e) { toast.error(errText(e)); } }
const paying = ref<any>(null); const payFrom = ref('outside'); const shiftNow = ref<any>(null);
async function openPay(s: any) { paying.value = s; try { shiftNow.value = (await api.get('/api/v1/hr/my-shift')).shift; } catch { shiftNow.value = null; } payFrom.value = shiftNow.value ? 'drawer' : 'outside'; }
async function pay() {
  busy.value = 'pay';
  try { await api.post(`/api/v1/hr/payslips/${paying.value.id}/pay`, { from: payFrom.value, shift_id: payFrom.value === 'drawer' ? shiftNow.value?.id : null }); paying.value = null; toast.success(t('المرتب اتصرف')); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
const adj = reactive<any>({ employee_id: '', kind: 'bonus', amount: null, reason: '' });
async function addAdj() {
  try { await api.post('/api/v1/hr/adjustments', { employee_id: adj.employee_id, month: month.value, kind: adj.kind, amount: Number(adj.amount), reason: adj.reason.trim() }); Object.assign(adj, { amount: null, reason: '' }); adjs.value = (await api.get('/api/v1/hr/adjustments' + qs({ month: month.value }))).items; }
  catch (e) { toast.error(errText(e)); }
}
async function dropAdj(a: any) { try { await api.del(`/api/v1/hr/adjustments/${a.id}`); adjs.value = adjs.value.filter((x) => x.id !== a.id); } catch (e) { toast.error(errText(e)); } }
watch(month, load);
onMounted(async () => {
  const [y, m] = thisMonth.value.split('-').map(Number);
  month.value = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);   // last month: the one usually closed
  try { people.value = (await api.get('/api/v1/hr/employees' + qs({ limit: 200 }))).items.map((e: any) => ({ value: e.id, label: e.name })); } catch { /* none */ }
});
</script>
<style>
.hr-link{border:0;background:none;padding:0;color:inherit;cursor:pointer;text-align:start}
.hr-link:hover strong{color:var(--brand)}
.hr-slip{white-space:pre-wrap;font-family:var(--font);font-size:var(--fs-sm);line-height:1.9;background:var(--tile-2);border-radius:var(--r-2);padding:14px;margin:0}
</style>
