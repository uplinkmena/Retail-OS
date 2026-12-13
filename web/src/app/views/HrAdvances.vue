<template>
  <div class="stack lg">
    <PageHeader :title="$t('السلف')" :description="$t('السلفة بتطلع من درج الوردية بتاعتك أو من بره، وبتتخصم من المرتب على أقساط أو تترجع كاش.')">
      <template #actions><UiButton v-if="can('hr.advances')" variant="primary" icon="plus" @click="openNew()">{{ $t('سلفة جديدة') }}</UiButton></template>
    </PageHeader>
    <div class="grid auto-4">
      <UiStat :label="$t('على الموظفين')" :value="fmtMoney(openRemaining, cur)" icon="wallet" tone="warning" />
    </div>
    <section class="panel">
      <UiTabs v-model="status" :tabs="[{ key: 'open', label: $t('عليها باقي') }, { key: 'done', label: $t('اتسددت') }, { key: 'all', label: $t('الكل') }]" />
      <div class="panel-body flush">
        <button v-for="a in items" :key="a.id" type="button" class="p-row hr-arow" @click="openOne(a.id)">
          <span class="grow stack" style="gap:2px;text-align:start">
            <strong class="sm">{{ a.name }} · <span class="mono ltr">{{ a.code }}</span></strong>
            <span class="caption t-3">{{ fmtMoney(a.amount, cur) }} · {{ $t('{0} قسط × {1}', [a.installments, fmtMoney(a.per_month, cur)]) }} · {{ a.paid_from === 'drawer' ? $t('من الدرج') : $t('من بره') }} · {{ fmtDate(a.created_at) }}</span>
          </span>
          <span class="stack" style="gap:2px;align-items:flex-end"><UiBadge :tone="ADV_TONE[a.status]">{{ ADV_STATUS[a.status] }}</UiBadge><span v-if="a.status === 'open'" class="num sm">{{ $t('باقي {0}', [fmtMoney(a.remaining, cur)]) }}</span></span>
        </button>
        <UiEmpty v-if="!loading && !items.length" icon="wallet" :title="$t('مفيش سلف هنا')" />
      </div>
    </section>

    <!-- a new advance -->
    <UiModal :open="adding" :title="$t('سلفة جديدة')" size="sm" @close="adding = false">
      <div class="stack">
        <UiField :label="$t('الموظف')" required v-slot="x"><UiSelect :id="x.id" v-model="f.employee_id" :options="people" /></UiField>
        <div class="form-grid">
          <UiField :label="$t('المبلغ')" required v-slot="x"><UiInput :id="x.id" v-model.number="f.amount" type="number" min="1" inputmode="decimal" /></UiField>
          <UiField :label="$t('على كام شهر')" v-slot="x"><UiInput :id="x.id" v-model.number="f.installments" type="number" min="1" max="24" inputmode="numeric" /></UiField>
        </div>
        <p v-if="Number(f.amount) > 0" class="caption t-2">{{ $t('هيتخصم {0} من مرتب كل شهر', [fmtMoney(Math.ceil((Number(f.amount) / Math.max(1, Number(f.installments) || 1)) * 100) / 100, cur)]) }}</p>
        <UiField :label="$t('أول خصم من مرتب شهر')" v-slot="x"><UiInput :id="x.id" v-model="f.start_month" type="month" /></UiField>
        <UiField :label="$t('الفلوس طالعة منين')" v-slot="x"><UiSelect :id="x.id" v-model="f.paid_from" :options="[{ value: 'drawer', label: $t('من درج الوردية بتاعتي') }, { value: 'outside', label: $t('من بره الدرج (جيبي، تحويل)') }]" /></UiField>
        <UiAlert v-if="f.paid_from === 'drawer' && !shift" tone="warning">{{ $t('مفيش وردية مفتوحة باسمك. افتح الوردية من الكاشير الأول، أو اختار «من بره الدرج».') }}</UiAlert>
        <p v-else-if="f.paid_from === 'drawer'" class="caption t-3">{{ $t('هتطلع كاش من ورديتك في {0}، وتظهر في تقفيل الوردية.', [shift.branch_name]) }}</p>
        <UiField :label="$t('ملاحظة')" v-slot="x"><UiInput :id="x.id" v-model="f.note" /></UiField>
      </div>
      <template #footer>
        <UiButton variant="primary" icon="check" :loading="busy" :disabled="!f.employee_id || !(Number(f.amount) > 0) || (f.paid_from === 'drawer' && !shift)" @click="save">{{ $t('اصرف السلفة') }}</UiButton>
        <UiButton variant="ghost" @click="adding = false">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>

    <!-- one advance -->
    <UiDrawer :open="!!one" :title="one ? `${one.advance.name} · ${one.advance.code}` : ''" width="520px" @close="one = null">
      <div v-if="one" class="stack lg">
        <div class="hr-totals">
          <div class="hr-total"><span>{{ $t('السلفة') }}</span><strong class="num">{{ fmtMoney(one.advance.amount, cur) }}</strong></div>
          <div class="hr-total"><span>{{ $t('القسط') }}</span><strong class="num">{{ fmtMoney(one.advance.per_month, cur) }}</strong></div>
          <div class="hr-total"><span>{{ $t('الباقي') }}</span><strong class="num">{{ fmtMoney(one.advance.remaining, cur) }}</strong></div>
        </div>
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('الحركات') }}</h2></div>
          <div class="panel-body flush">
            <div v-for="(mv, i) in one.moves" :key="i" class="p-row"><span class="grow stack" style="gap:0"><span class="sm">{{ ADV_MOVE[mv.kind] }}</span><span class="caption t-3">{{ fmtDate(mv.created_at, true) }} · {{ mv.by_label }}{{ mv.note ? ` · ${mv.note}` : '' }}</span></span><strong class="num sm">{{ fmtMoney(mv.amount, cur) }}</strong></div>
          </div>
        </section>
        <div v-if="one.advance.status === 'open' && can('hr.advances')" class="stack">
          <div class="form-grid">
            <UiField :label="$t('سدّد كاش')" v-slot="x"><UiInput :id="x.id" v-model.number="repay.amount" type="number" min="1" inputmode="decimal" /></UiField>
            <UiField :label="$t('دخلت فين')" v-slot="x"><UiSelect :id="x.id" v-model="repay.to" :options="[{ value: 'drawer', label: $t('درج ورديتي') }, { value: 'outside', label: $t('بره الدرج') }]" /></UiField>
          </div>
          <span class="row wrap">
            <UiButton variant="primary" icon="cash" :loading="busy" :disabled="!(Number(repay.amount) > 0) || (repay.to === 'drawer' && !shift)" @click="doRepay">{{ $t('سجّل السداد') }}</UiButton>
            <UiButton v-if="one.advance.remaining === one.advance.amount" variant="ghost" icon="ban" @click="doCancel">{{ $t('الغي السلفة') }}</UiButton>
          </span>
          <p class="caption t-3">{{ $t('الأقساط بتتخصم من المرتب لوحدها لما تقفل الشهر.') }}</p>
        </div>
      </div>
    </UiDrawer>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiAlert, UiBadge, UiButton, UiDrawer, UiEmpty, UiField, UiInput, UiModal, UiSelect, UiStat, UiTabs, fmtDate, fmtMoney, prompt, storeDay, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { ADV_MOVE, ADV_STATUS, ADV_TONE } from '../hr';
import '../hr.css';
import '../used.css';

/** Advances on salary: paid from the cashier's own drawer (so the shift still counts right) or from outside, then paid back. */
const route = useRoute();
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
const status = ref('open'); const items = ref<any[]>([]); const loading = ref(false); const busy = ref(false); const openRemaining = ref(0);
const people = ref<{ value: string; label: string }[]>([]); const shift = ref<any>(null);
async function load() {
  loading.value = true;
  try { const r = await api.get('/api/v1/hr/advances' + qs({ status: status.value, limit: 200 })); items.value = r.items; openRemaining.value = r.open_remaining; }
  catch (e) { toast.error(errText(e)); } finally { loading.value = false; }
}
async function loadShift() { try { shift.value = (await api.get('/api/v1/hr/my-shift')).shift; } catch { shift.value = null; } }
const adding = ref(false); const f = reactive<any>({ employee_id: '', amount: null, installments: 1, start_month: '', paid_from: 'drawer', note: '' });
async function openNew(emp?: string) { await loadShift(); Object.assign(f, { employee_id: emp || '', amount: null, installments: 1, start_month: storeDay(tz.value).slice(0, 7), paid_from: shift.value ? 'drawer' : 'outside', note: '' }); adding.value = true; }
async function save() {
  busy.value = true;
  try {
    const a = await api.post('/api/v1/hr/advances', { employee_id: f.employee_id, amount: Number(f.amount), installments: Math.max(1, Number(f.installments) || 1), start_month: f.start_month || null,
      paid_from: f.paid_from, shift_id: f.paid_from === 'drawer' ? shift.value?.id : null, note: f.note || null });
    adding.value = false; toast.success(t('السلفة {0} اتصرفت', [a.code])); status.value = 'open'; await load();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
const one = ref<any>(null); const repay = reactive<any>({ amount: null, to: 'drawer' });
async function openOne(id: string) { try { one.value = await api.get(`/api/v1/hr/advances/${id}`); repay.amount = null; await loadShift(); repay.to = shift.value ? 'drawer' : 'outside'; } catch (e) { toast.error(errText(e)); } }
async function doRepay() {
  busy.value = true;
  try { await api.post(`/api/v1/hr/advances/${one.value.advance.id}/repay`, { amount: Number(repay.amount), to: repay.to, shift_id: repay.to === 'drawer' ? shift.value?.id : null }); toast.success(t('السداد اتسجل')); await openOne(one.value.advance.id); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
async function doCancel() {
  const reason = await prompt({ title: t('الغي السلفة؟'), message: one.value.advance.paid_from === 'drawer' ? t('الفلوس هترجع درج ورديتك.') : undefined, label: t('السبب'), confirmLabel: t('الغيها'), danger: true });
  if (!reason || reason.trim().length < 3) return;
  try { await api.post(`/api/v1/hr/advances/${one.value.advance.id}/cancel`, { reason: reason.trim(), shift_id: shift.value?.id ?? null }); one.value = null; toast.success(t('السلفة اتلغت')); await load(); }
  catch (e) { toast.error(errText(e)); }
}
watch(status, load);
onMounted(async () => {
  await load();
  try { people.value = (await api.get('/api/v1/hr/employees' + qs({ limit: 200 }))).items.map((e: any) => ({ value: e.id, label: e.name })); } catch { /* none */ }
  if (route.query.new && can('hr.advances')) openNew(String(route.query.employee || ''));
  if (route.query.open) openOne(String(route.query.open));
});
</script>
<style>
.hr-arow{width:100%;border:0;background:none;cursor:pointer;align-items:center;gap:12px;color:inherit;font:inherit}
.hr-arow:hover{background:var(--tile-2)}
</style>
