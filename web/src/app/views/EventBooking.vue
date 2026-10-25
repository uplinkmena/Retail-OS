<template>
  <div class="stack lg">
    <UiSkeleton v-if="!d" :lines="10" />
    <template v-else>
      <PageHeader :title="b.title || b.kind_text" :description="`${b.customer_label} · ${dayText(b.day, true)} · ${b.space}`" :crumbs="[{ label: $t('الحجوزات'), to: '/events' }, { label: b.code }]">
        <template #status><UiBadge :tone="EVENT_TONE[b.status]" dot>{{ EVENT_STATUS()[b.status] }}</UiBadge></template>
        <template #actions>
          <UiButton icon="printer" :to="`/events/${b.id}/contract`">{{ $t('العقد') }}</UiButton>
          <UiButton v-if="open && can('events.book')" icon="edit" :to="`/events/${b.id}/edit`">{{ $t('تعديل') }}</UiButton>
        </template>
      </PageHeader>

      <UiAlert v-if="b.status === 'request'" tone="info">{{ $t('ده طلب من التطبيق — اتصل بالعميل، ولو اتفقتوا اضغط «تأكيد» أو خد العربون.') }}</UiAlert>
      <UiAlert v-else-if="b.status === 'hold' && b.hold_until" tone="warning">{{ $t('حجز مبدئي — اليوم محجوز لحد {0}. لو العربون ماتدفعش، الحجز بيتلغي لوحده.', [stamp(b.hold_until)]) }}</UiAlert>
      <UiAlert v-else-if="b.status === 'cancelled'" tone="neutral">{{ $t('اتلغى: {0}', [b.cancelled_reason || '—']) }}</UiAlert>

      <div class="bk-grid">
        <div class="stack lg">
          <section class="panel">
            <div class="panel-head"><h2>{{ $t('تفاصيل المناسبة') }}</h2></div>
            <div class="panel-body">
              <dl class="kv">
                <dt>{{ $t('رقم الحجز') }}</dt><dd class="mono ltr">{{ b.code }}</dd>
                <dt>{{ $t('الميعاد') }}</dt><dd>{{ dayText(b.day, true) }} · {{ tm(b.starts_at) }} – {{ tm(b.ends_at) }}</dd>
                <dt>{{ $t('القاعة') }}</dt><dd>{{ b.space }}</dd>
                <dt>{{ $t('الضيوف') }}</dt><dd class="num">{{ b.guests }}</dd>
                <dt>{{ $t('الباقة') }}</dt><dd>{{ b.package || $t('القاعة بس') }}</dd>
                <dt>{{ $t('صاحب المناسبة') }}</dt><dd>{{ b.customer_label }}<template v-if="b.phone"> · <a :href="`tel:${b.phone}`" class="mono ltr">{{ b.phone }}</a></template></dd>
                <dt v-if="b.coordinator">{{ $t('المسؤول') }}</dt><dd v-if="b.coordinator">{{ b.coordinator }}</dd>
                <dt v-if="b.notes">{{ $t('ملاحظات') }}</dt><dd v-if="b.notes" style="white-space:pre-wrap">{{ b.notes }}</dd>
              </dl>
            </div>
          </section>

          <section class="panel">
            <div class="panel-head"><h2>{{ $t('الحساب') }}</h2></div>
            <div class="panel-body">
              <div class="bk-lines">
                <div v-for="(l, i) in b.lines" :key="i" class="bk-line"><span class="grow">{{ l.name }}<span v-if="l.qty > 1" class="t-3 num"> × {{ l.qty }}</span></span><span class="num">{{ fmtMoney(l.amount, cur) }}</span></div>
              </div>
              <div v-if="b.discount > 0" class="bk-sum sm"><span>{{ $t('خصم') }}</span><span class="num t-ok">− {{ fmtMoney(b.discount, cur) }}</span></div>
              <div class="bk-sum big"><span>{{ $t('الإجمالي') }}</span><span class="num">{{ fmtMoney(b.total, cur) }}</span></div>
            </div>
          </section>

          <section class="panel">
            <div class="panel-head"><h2>{{ $t('قايمة التجهيز') }}</h2><span class="caption t-3">{{ $t('{0} من {1}', [d.tasks.filter((x: any) => x.done_at).length, d.tasks.length]) }}</span></div>
            <div class="panel-body flush">
              <label v-for="x in d.tasks" :key="x.id" class="bk-task" :class="{ done: x.done_at }">
                <input type="checkbox" :checked="!!x.done_at" :disabled="!open" @change="toggleTask(x)" />
                <span class="grow sm">{{ x.title }}</span>
                <span v-if="x.done_at" class="caption t-3">{{ x.done_by }}</span>
                <span v-else-if="x.due_on" class="caption" :class="x.due_on < today ? 't-bad' : 't-3'">{{ dayText(x.due_on) }}</span>
                <UiButton v-if="open && can('events.book')" size="sm" variant="ghost" icon="trash" :aria-label="$t('شيل')" @click.prevent="delTask(x)" />
              </label>
              <div v-if="open && can('events.book')" class="bk-task">
                <UiInput v-model="newTask" :placeholder="$t('ضيف حاجة للقايمة…')" style="flex:1" :aria-label="$t('مهمة جديدة')" @enter="addTask" />
                <UiButton size="sm" icon="plus" :disabled="newTask.trim().length < 2" @click="addTask">{{ $t('ضيف') }}</UiButton>
              </div>
            </div>
          </section>
        </div>

        <!-- money -->
        <aside class="bk-side stack">
          <section class="panel">
            <div class="panel-head"><h2>{{ $t('الفلوس') }}</h2></div>
            <div class="panel-body stack">
              <div class="bk-sum"><span class="sm t-2">{{ $t('الإجمالي') }}</span><strong class="num">{{ fmtMoney(b.total, cur) }}</strong></div>
              <div class="bk-sum"><span class="sm t-2">{{ $t('اتدفع') }}</span><strong class="num t-ok">{{ fmtMoney(b.paid, cur) }}</strong></div>
              <div class="bk-bar" role="progressbar" :aria-valuenow="paidPct" aria-valuemin="0" aria-valuemax="100"><span :style="{ width: paidPct + '%' }"></span></div>
              <div v-if="b.status !== 'cancelled'" class="bk-sum big"><span>{{ $t('الباقي') }}</span><span class="num" :class="b.left > 0 ? 't-bad' : 't-ok'">{{ fmtMoney(b.left, cur) }}</span></div>
              <div v-if="(b.status === 'hold' || b.status === 'request') && b.deposit_required > b.paid" class="caption t-2">{{ $t('العربون المطلوب {0} — لما يتدفع الحجز بيتأكد لوحده.', [fmtMoney(b.deposit_required, cur)]) }}</div>
              <div v-if="b.refunded > 0" class="caption t-3">{{ $t('اترجع للعميل {0}', [fmtMoney(b.refunded, cur)]) }}</div>
              <div v-if="b.sale_id" class="row" style="gap:8px"><UiIcon name="receipt" :size="16" class="t-3" /><router-link :to="`/receipt/${b.sale_id}`" target="_blank" class="sm">{{ $t('الفاتورة {0}', [b.sale_code]) }}</router-link></div>

              <div class="stack sm-gap">
                <UiButton v-if="open && b.left > 0 && can('events.book')" variant="primary" icon="cash" block @click="openPay">{{ $t('خد دفعة') }}</UiButton>
                <UiButton v-if="(b.status === 'hold' || b.status === 'request') && can('events.book')" icon="check" block :loading="busy === 'confirm'" @click="doConfirm">{{ $t('تأكيد الحجز') }}</UiButton>
                <UiButton v-if="b.status === 'confirmed' && can('events.book') && can('pos.sell')" :variant="b.day <= today ? 'primary' : 'secondary'" icon="receipt" block @click="openClose">{{ $t('قفل الحجز وطلّع الفاتورة') }}</UiButton>
                <UiButton v-if="open && can('events.manage')" variant="ghost" icon="ban" block @click="openCancel">{{ $t('إلغاء الحجز') }}</UiButton>
              </div>
            </div>
          </section>

          <section v-if="d.payments.length" class="panel">
            <div class="panel-head"><h2>{{ $t('المدفوعات') }}</h2></div>
            <div class="panel-body flush">
              <div v-for="(p, i) in d.payments" :key="i" class="nf-row">
                <span class="grow stack" style="gap:0"><span class="sm">{{ p.kind === 'refund' ? $t('رجوع للعميل') : methodText(p.method) }}<template v-if="p.reference"> · <span class="mono ltr">{{ p.reference }}</span></template></span><span class="caption t-3">{{ stamp(p.at) }} · {{ p.by_label }}</span></span>
                <strong class="num" :class="p.kind === 'refund' ? 't-bad' : 't-ok'">{{ p.kind === 'refund' ? '−' : '+' }} {{ fmtMoney(p.amount, cur) }}</strong>
              </div>
            </div>
          </section>
        </aside>
      </div>
    </template>

    <!-- take a payment -->
    <UiModal :open="payOpen" :title="$t('دفعة من {0}', [b?.customer_label || ''])" size="sm" @close="payOpen = false">
      <div class="stack">
        <div class="row between"><span class="sm t-2">{{ b?.code }}</span><strong class="num">{{ $t('باقي {0}', [fmtMoney(b?.left || 0, cur)]) }}</strong></div>
        <UiField :label="$t('المبلغ')" :hint="b && b.status !== 'confirmed' ? $t('العربون {0}', [fmtMoney(b.deposit_required, cur)]) : ''" v-slot="x"><UiInput :id="x.id" v-model="pay.amount" type="number" dir="ltr" /></UiField>
        <UiField :label="$t('طريقة الدفع')" v-slot="x"><UiSelect :id="x.id" v-model="pay.method" :options="METHODS()" /></UiField>
        <UiField v-if="pay.method !== 'cash'" :label="$t('رقم العملية (اختياري)')" v-slot="x"><UiInput :id="x.id" v-model="pay.reference" dir="ltr" /></UiField>
        <p class="caption t-3" style="margin:0">{{ $t('الكاش بيدخل الدرج بتاعك (لازم تكون فاتح وردية). الفلوس دي أمانة على الحجز لحد ما يتقفل.') }}</p>
      </div>
      <template #footer>
        <UiButton variant="primary" icon="check" :disabled="!(Number(pay.amount) > 0) || Number(pay.amount) > (b?.left || 0) + 0.001" :loading="busy === 'pay'" @click="doPay">{{ $t('خد {0}', [fmtMoney(Number(pay.amount) || 0, cur)]) }}</UiButton>
        <UiButton variant="ghost" @click="payOpen = false">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>

    <!-- close: one invoice -->
    <UiModal :open="closeOpen" :title="$t('قفل الحجز {0}', [b?.code || ''])" size="sm" @close="closeOpen = false">
      <div v-if="b" class="stack">
        <dl class="kv">
          <dt>{{ $t('الإجمالي') }}</dt><dd class="num">{{ fmtMoney(b.total, cur) }}</dd>
          <dt>{{ $t('اتدفع قبل كده') }}</dt><dd class="num">{{ fmtMoney(b.paid, cur) }}</dd>
          <dt>{{ $t('الباقي دلوقتي') }}</dt><dd class="num"><strong>{{ fmtMoney(b.left, cur) }}</strong></dd>
        </dl>
        <UiField v-if="registers.length > 1" :label="$t('الخزنة')" v-slot="x"><UiSelect :id="x.id" v-model="cl.register_id" :options="registers.map((r: any) => ({ value: r.id, label: r.name }))" /></UiField>
        <UiAlert v-if="!registers.length" tone="warning">{{ $t('مفيش خزنة — ضيف نقطة بيع من الفروع والمخازن.') }}</UiAlert>
        <template v-if="b.left > 0">
          <UiField :label="$t('الباقي هيتدفع')" v-slot="x"><UiSelect :id="x.id" v-model="cl.method" :options="METHODS()" /></UiField>
          <UiField v-if="cl.method !== 'cash'" :label="$t('رقم العملية (اختياري)')" v-slot="x"><UiInput :id="x.id" v-model="cl.reference" dir="ltr" /></UiField>
        </template>
        <p class="caption t-3" style="margin:0">{{ $t('بتطلع فاتورة واحدة بالإجمالي: اللي اتدفع قبل كده بيتخصم منها، والباقي بيتدفع دلوقتي.') }}</p>
      </div>
      <template #footer>
        <UiButton variant="primary" icon="receipt" :disabled="!cl.register_id" :loading="busy === 'close'" @click="doClose">{{ b && b.left > 0 ? $t('حصّل {0} واقفل', [fmtMoney(b.left, cur)]) : $t('اقفل') }}</UiButton>
        <UiButton variant="ghost" @click="closeOpen = false">{{ $t('رجوع') }}</UiButton>
      </template>
    </UiModal>

    <!-- cancel -->
    <UiModal :open="cancelOpen" :title="$t('إلغاء الحجز {0}', [b?.code || ''])" size="sm" @close="cancelOpen = false">
      <div v-if="b" class="stack">
        <UiField :label="$t('السبب')" v-slot="x"><UiInput :id="x.id" v-model="cn.reason" :placeholder="$t('العميل اعتذر')" /></UiField>
        <template v-if="b.paid > 0">
          <UiField :label="$t('هترجّع للعميل كام؟')" :hint="$t('اتدفع {0} — اللي مش هيرجع بيتسجل إيراد بفاتورة', [fmtMoney(b.paid, cur)])" v-slot="x"><UiInput :id="x.id" v-model="cn.refund" type="number" dir="ltr" /></UiField>
          <div class="row" style="gap:8px;flex-wrap:wrap">
            <UiButton size="sm" variant="ghost" @click="cn.refund = String(b.paid)">{{ $t('كله') }}</UiButton>
            <UiButton size="sm" variant="ghost" @click="cn.refund = '0'">{{ $t('ولا حاجة') }}</UiButton>
          </div>
          <UiField v-if="Number(cn.refund) > 0" :label="$t('هيرجع إزاي')" v-slot="x"><UiSelect :id="x.id" v-model="cn.method" :options="METHODS()" /></UiField>
          <UiField v-if="kept > 0 && registers.length > 1" :label="$t('الخزنة (لفاتورة المبلغ المحتفظ بيه)')" v-slot="x"><UiSelect :id="x.id" v-model="cn.register_id" :options="registers.map((r: any) => ({ value: r.id, label: r.name }))" /></UiField>
          <div class="row between sm"><span class="t-2">{{ $t('المحل هيحتفظ بـ') }}</span><strong class="num">{{ fmtMoney(kept, cur) }}</strong></div>
        </template>
      </div>
      <template #footer>
        <UiButton variant="danger" icon="ban" :disabled="cn.reason.trim().length < 2 || Number(cn.refund) < 0 || Number(cn.refund) > (b?.paid || 0) + 0.001 || (kept > 0 && !cn.register_id)" :loading="busy === 'cancel'" @click="doCancel">{{ $t('إلغاء الحجز') }}</UiButton>
        <UiButton variant="ghost" @click="cancelOpen = false">{{ $t('رجوع') }}</UiButton>
      </template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useRoute } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiAlert, UiBadge, UiButton, UiField, UiIcon, UiInput, UiModal, UiSelect, UiSkeleton, confirm, fmtMoney, pct, storeDay, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { EVENT_STATUS, EVENT_TONE, METHODS, dayText, methodText, stampIn, timeIn } from '../bookings';
import '../nursery.css';
import '../bookings.css';

/** One booking: what was agreed, what was paid, what is left — and every step from deposit to the closing invoice. */
const route = useRoute();
const id = String(route.params.id);
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
const today = computed(() => storeDay(tz.value));
const tm = (s: any) => timeIn(s, tz.value); const stamp = (s: any) => stampIn(s, tz.value);
const d = ref<any>(null); const busy = ref('');
const b = computed(() => d.value?.booking);
const open = computed(() => !!b.value && !['done', 'cancelled'].includes(b.value.status));
const paidPct = computed(() => (b.value ? pct(b.value.paid, b.value.total) : 0));
const r2 = (n: number) => Math.round(n * 100) / 100;

async function load() { try { d.value = await api.get(`/api/v1/events/bookings/${id}`); } catch (e) { toast.error(errText(e)); } }
const registers = ref<any[]>([]);
async function loadRegisters() { if (!registers.value.length) { try { registers.value = (await api.get('/api/v1/pos/boot')).registers; } catch { registers.value = []; } } }
const firstRegister = () => registers.value.find((r: any) => r.open_shifts > 0)?.id || registers.value[0]?.id || '';

// a payment
const payOpen = ref(false); const pay = reactive({ amount: '', method: 'cash', reference: '' });
function openPay() {
  const x = b.value; const toDeposit = r2(x.deposit_required - x.paid);
  Object.assign(pay, { amount: String(x.status !== 'confirmed' && toDeposit > 0 ? Math.min(toDeposit, x.left) : x.left), method: 'cash', reference: '' });
  payOpen.value = true;
}
async function doPay() {
  busy.value = 'pay';
  try {
    const r = await api.post(`/api/v1/events/bookings/${id}/payments`, { amount: Number(pay.amount), method: pay.method, reference: pay.reference || null });
    toast.success(r.status === 'confirmed' && b.value.status !== 'confirmed' ? t('اتدفع والحجز اتأكد') : t('الدفعة اتسجلت')); payOpen.value = false; await load();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function doConfirm() {
  if (!(await confirm({ title: t('تأكيد الحجز؟'), message: b.value.paid < b.value.deposit_required ? t('العربون لسه ماتدفعش كله. الحجز هيتأكد ومش هيتلغي لوحده.') : '', confirmLabel: t('تأكيد') }))) return;
  busy.value = 'confirm';
  try { await api.post(`/api/v1/events/bookings/${id}/confirm`, {}); toast.success(t('الحجز اتأكد')); await load(); } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}

// close
const closeOpen = ref(false); const cl = reactive({ register_id: '', method: 'cash', reference: '' });
async function openClose() {
  if (b.value.day > today.value && !(await confirm({ title: t('المناسبة لسه ماجاتش'), message: t('تقفل الحجز وتطلّع الفاتورة دلوقتي قبل يوم {0}؟', [dayText(b.value.day, true)]), confirmLabel: t('أيوه، اقفل') }))) return;
  await loadRegisters(); Object.assign(cl, { register_id: firstRegister(), method: 'cash', reference: '' }); closeOpen.value = true; }
async function doClose() {
  busy.value = 'close';
  try {
    const x = b.value;
    const r = await api.post(`/api/v1/events/bookings/${id}/close`, { register_id: cl.register_id, rest: x.left > 0 ? [{ method: cl.method, amount: x.left, reference: cl.reference || null }] : [] });
    toast.success(t('الحجز اتقفل — فاتورة {0}', [r.sale.code])); closeOpen.value = false; await load();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}

// cancel
const cancelOpen = ref(false); const cn = reactive({ reason: '', refund: '0', method: 'cash', register_id: '' });
const kept = computed(() => (b.value ? Math.max(0, r2(b.value.paid - (Number(cn.refund) || 0))) : 0));
async function openCancel() { await loadRegisters(); Object.assign(cn, { reason: '', refund: String(b.value.paid), method: 'cash', register_id: firstRegister() }); cancelOpen.value = true; }
async function doCancel() {
  busy.value = 'cancel';
  try {
    const r = await api.post(`/api/v1/events/bookings/${id}/cancel`, { reason: cn.reason.trim(), refund: Number(cn.refund) || 0, method: cn.method, register_id: kept.value > 0 ? cn.register_id : null });
    toast.success(r.refund > 0 ? t('الحجز اتلغى ورجع {0}', [fmtMoney(r.refund, cur.value)]) : t('الحجز اتلغى')); cancelOpen.value = false; await load();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}

// the checklist
const newTask = ref('');
async function toggleTask(x: any) {
  try { const r = await api.put(`/api/v1/events/tasks/${x.id}`, { done: !x.done_at }); Object.assign(x, { done_at: r.done_at, done_by: r.done_by }); } catch (e) { toast.error(errText(e)); }
}
async function addTask() {
  if (newTask.value.trim().length < 2) return;
  try { await api.post(`/api/v1/events/bookings/${id}/tasks`, { title: newTask.value.trim() }); newTask.value = ''; await load(); } catch (e) { toast.error(errText(e)); }
}
async function delTask(x: any) {
  try { await api.del(`/api/v1/events/tasks/${x.id}`); d.value.tasks = d.value.tasks.filter((y: any) => y.id !== x.id); } catch (e) { toast.error(errText(e)); }
}
onMounted(load);
</script>
