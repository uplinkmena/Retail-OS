<template>
  <div class="stack lg">
    <UiSkeleton v-if="!d" :lines="10" />
    <template v-else>
      <PageHeader :title="o.customer_label" :description="o.status === 'request' ? (o.address || '') : $t('{0} قطعة · هتجهز {1}', [o.pieces, stamp(o.due_at)])" :crumbs="[{ label: $t('التذاكر'), to: '/laundry' }, { label: o.code }]">
        <template #status><UiBadge :tone="late ? 'danger' : STATUS_TONE[o.status]" dot>{{ late ? $t('متأخرة') : STATUS()[o.status] }}</UiBadge><UiBadge v-if="o.express" tone="danger">{{ $t('مستعجل') }}</UiBadge></template>
        <template #actions>
          <UiButton v-if="o.status !== 'request'" icon="printer" :to="`/laundry/${o.id}/print`">{{ $t('طباعة الإيصال والتيكتات') }}</UiButton>
          <UiButton v-if="(o.status === 'received' || o.status === 'ready') && can('laundry.counter')" icon="whatsapp" :loading="busy === 'remind'" @click="remind">{{ o.status === 'ready' ? $t('ابعت «جاهزة»') : $t('ابعت الإيصال') }}</UiButton>
        </template>
      </PageHeader>

      <UiAlert v-if="o.status === 'request'" tone="info">{{ $t('طلب استلام من البيت {0}. لما الهدوم توصل، اضغط «استلم القطع» وسجّلها.', [o.pickup_at ? stamp(o.pickup_at) : '']) }}</UiAlert>
      <UiAlert v-else-if="o.status === 'cancelled'" tone="neutral">{{ $t('اتلغت: {0}', [o.cancelled_reason || '—']) }}</UiAlert>

      <div class="bk-grid">
        <div class="stack lg">
          <section v-if="o.status !== 'request'" class="panel">
            <div class="panel-head"><h2>{{ $t('القطع') }}</h2>
              <UiButton v-if="o.status === 'received' && can('laundry.work')" size="sm" variant="ghost" icon="check" :loading="busy === 'ready'" @click="allReady">{{ $t('كلها جاهزة') }}</UiButton></div>
            <div class="panel-body flush">
              <div v-for="p in d.pieces" :key="p.id" class="nf-row">
                <span class="mono ltr caption t-3" style="min-width:76px">{{ p.tag }}</span>
                <span class="grow stack" style="gap:2px;min-width:0">
                  <strong class="sm">{{ p.item_name }} <span class="t-3">· {{ SERVICE()[p.service] }}</span><template v-if="p.unit !== 'piece'"> <span class="t-3 num">({{ p.qty }} {{ UNIT()[p.unit] }})</span></template></strong>
                  <span class="caption t-3">{{ [p.color, ...(p.defects || [])].filter(Boolean).join(' · ') || '—' }}</span>
                </span>
                <span class="num sm">{{ fmtMoney(p.amount, cur) }}</span>
                <button v-if="o.status === 'received' && can('laundry.work') && p.stage !== 'ready'" type="button" class="lo-stage" :class="p.stage" :title="$t('للمرحلة الجاية')" @click="step(p)">{{ STAGE()[p.stage] }} ›</button>
                <UiBadge v-else :tone="STAGE_TONE[p.stage]" dot>{{ STAGE()[p.stage] }}</UiBadge>
              </div>
            </div>
          </section>

          <section class="panel">
            <div class="panel-head"><h2>{{ $t('التفاصيل') }}</h2></div>
            <div class="panel-body">
              <dl class="kv">
                <dt>{{ $t('رقم التذكرة') }}</dt><dd class="mono ltr">{{ o.code }}</dd>
                <dt>{{ $t('العميل') }}</dt><dd>{{ o.customer_label }}<template v-if="o.phone"> · <a :href="`tel:${o.phone}`" class="mono ltr">{{ o.phone }}</a></template></dd>
                <dt>{{ $t('الاستلام') }}</dt><dd>{{ stamp(o.created_at) }}</dd>
                <dt v-if="o.due_at">{{ $t('هتجهز') }}</dt><dd v-if="o.due_at" :class="late ? 't-bad' : ''">{{ stamp(o.due_at) }}</dd>
                <dt v-if="o.ready_at">{{ $t('جهزت') }}</dt><dd v-if="o.ready_at">{{ stamp(o.ready_at) }}</dd>
                <dt v-if="o.delivered_at">{{ $t('اتسلّمت') }}</dt><dd v-if="o.delivered_at">{{ stamp(o.delivered_at) }} ({{ o.delivered_by }})</dd>
                <dt>{{ $t('التسليم') }}</dt><dd>{{ o.delivery === 'home' ? $t('توصيل للبيت') : $t('استلام من {place}') }}<template v-if="o.address"> — {{ o.address }}</template></dd>
                <dt>{{ $t('الرف') }}</dt><dd><span class="row" style="gap:8px">{{ o.rack || '—' }}<UiButton v-if="open && can('laundry.counter')" size="sm" variant="ghost" icon="edit" :aria-label="$t('غيّر الرف')" @click="setRack" /></span></dd>
                <dt v-if="o.notes">{{ $t('ملاحظات') }}</dt><dd v-if="o.notes" style="white-space:pre-wrap">{{ o.notes }}</dd>
              </dl>
            </div>
          </section>
        </div>

        <aside class="bk-side stack">
          <section class="panel">
            <div class="panel-head"><h2>{{ $t('الحساب') }}</h2></div>
            <div class="panel-body stack">
              <div class="bk-sum sm"><span>{{ $t('القطع') }}</span><span class="num">{{ fmtMoney(o.subtotal, cur) }}</span></div>
              <div v-if="o.covered > 0" class="bk-sum sm t-ok"><span>{{ $t('من الاشتراك ({0} قطعة)', [o.covered_pieces]) }}</span><span class="num">− {{ fmtMoney(o.covered, cur) }}</span></div>
              <div v-if="o.express_fee > 0" class="bk-sum sm"><span>{{ $t('مستعجل') }}</span><span class="num">+ {{ fmtMoney(o.express_fee, cur) }}</span></div>
              <div v-if="o.discount > 0" class="bk-sum sm"><span>{{ $t('خصم') }}</span><span class="num">− {{ fmtMoney(o.discount, cur) }}</span></div>
              <div class="bk-sum big"><span>{{ $t('الإجمالي') }}</span><span class="num">{{ fmtMoney(o.total, cur) }}</span></div>
              <div class="bk-sum sm"><span class="t-2">{{ $t('اتدفع') }}</span><span class="num t-ok">{{ fmtMoney(o.paid, cur) }}</span></div>
              <div v-if="open" class="bk-sum"><strong>{{ $t('الباقي') }}</strong><strong class="num" :class="o.left > 0 ? 't-bad' : 't-ok'">{{ fmtMoney(o.left, cur) }}</strong></div>
              <div v-if="o.sale_id" class="row" style="gap:8px"><UiIcon name="receipt" :size="16" class="t-3" /><router-link :to="`/receipt/${o.sale_id}`" target="_blank" class="sm">{{ $t('فاتورة {0}', [o.sale_code]) }}</router-link></div>

              <div class="stack sm-gap">
                <UiButton v-if="o.status === 'request' && can('laundry.counter')" variant="primary" icon="plus" block :to="`/laundry/new?request=${o.id}`">{{ $t('استلم القطع') }}</UiButton>
                <UiButton v-if="(o.status === 'ready' || o.status === 'received') && can('laundry.counter') && can('pos.sell')" :variant="o.status === 'ready' ? 'primary' : 'secondary'" icon="check" block @click="openDeliver">{{ o.left > 0 ? $t('تسليم وتحصيل {0}', [fmtMoney(o.left, cur)]) : $t('تسليم') }}</UiButton>
                <UiButton v-if="open && o.status !== 'request' && o.left > 0 && can('laundry.counter')" icon="cash" block @click="openPay">{{ $t('خد دفعة') }}</UiButton>
                <UiButton v-if="open && can('laundry.manage')" variant="ghost" icon="ban" block @click="cancel">{{ $t('إلغاء التذكرة') }}</UiButton>
              </div>
            </div>
          </section>
          <section v-if="d.payments.length" class="panel">
            <div class="panel-head"><h2>{{ $t('المدفوعات') }}</h2></div>
            <div class="panel-body flush">
              <div v-for="(p, i) in d.payments" :key="i" class="nf-row">
                <span class="grow stack" style="gap:0"><span class="sm">{{ p.kind === 'refund' ? $t('رجوع للعميل') : methodText(p.method) }}</span><span class="caption t-3">{{ stamp(p.at) }} · {{ p.by_label }}</span></span>
                <strong class="num" :class="p.kind === 'refund' ? 't-bad' : 't-ok'">{{ p.kind === 'refund' ? '−' : '+' }} {{ fmtMoney(p.amount, cur) }}</strong>
              </div>
            </div>
          </section>
        </aside>
      </div>
    </template>

    <UiModal :open="payOpen" :title="$t('دفعة')" size="sm" @close="payOpen = false">
      <div class="stack">
        <UiField :label="$t('المبلغ')" :hint="$t('الباقي {0}', [fmtMoney(o?.left || 0, cur)])" v-slot="x"><UiInput :id="x.id" v-model="pay.amount" type="number" dir="ltr" /></UiField>
        <UiField :label="$t('طريقة الدفع')" v-slot="x"><UiSelect :id="x.id" v-model="pay.method" :options="METHODS()" /></UiField>
      </div>
      <template #footer>
        <UiButton variant="primary" icon="check" :disabled="!(Number(pay.amount) > 0) || Number(pay.amount) > (o?.left || 0) + 0.001" :loading="busy === 'pay'" @click="doPay">{{ $t('خد {0}', [fmtMoney(Number(pay.amount) || 0, cur)]) }}</UiButton>
        <UiButton variant="ghost" @click="payOpen = false">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>

    <UiModal :open="delOpen" :title="$t('تسليم {0}', [o?.code || ''])" size="sm" @close="delOpen = false">
      <div v-if="o" class="stack">
        <UiAlert v-if="o.status !== 'ready'" tone="warning">{{ $t('في قطع لسه مش جاهزة. هتتسلّم زي ما هي.') }}</UiAlert>
        <dl class="kv"><dt>{{ $t('الإجمالي') }}</dt><dd class="num">{{ fmtMoney(o.total, cur) }}</dd><dt>{{ $t('اتدفع') }}</dt><dd class="num">{{ fmtMoney(o.paid, cur) }}</dd><dt>{{ $t('الباقي دلوقتي') }}</dt><dd class="num"><strong>{{ fmtMoney(o.left, cur) }}</strong></dd></dl>
        <UiField v-if="o.total > 0 && registers.length > 1" :label="$t('الخزنة')" v-slot="x"><UiSelect :id="x.id" v-model="del.register_id" :options="registers.map((r: any) => ({ value: r.id, label: r.name }))" /></UiField>
        <UiField v-if="o.left > 0" :label="$t('الباقي هيتدفع')" v-slot="x"><UiSelect :id="x.id" v-model="del.method" :options="METHODS()" /></UiField>
      </div>
      <template #footer>
        <UiButton variant="primary" icon="check" :disabled="!!o && o.total > 0 && !del.register_id" :loading="busy === 'deliver'" @click="doDeliver">{{ o && o.left > 0 ? $t('حصّل {0} وسلّم', [fmtMoney(o.left, cur)]) : $t('سلّم') }}</UiButton>
        <UiButton variant="ghost" @click="delOpen = false">{{ $t('رجوع') }}</UiButton>
      </template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useRoute } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiAlert, UiBadge, UiButton, UiField, UiIcon, UiInput, UiModal, UiSelect, UiSkeleton, fmtMoney, prompt, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { stampIn } from '../bookings';
import { METHODS, SERVICE, STAGE, STAGE_TONE, STATUS, STATUS_TONE, UNIT, methodText } from '../laundry';
import '../nursery.css';
import '../bookings.css';

/** One ticket: its pieces and where each one is, the money, and collection — one invoice for the lot. */
const route = useRoute(); const id = String(route.params.id);
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
const stamp = (s: any) => stampIn(s, tz.value);
const d = ref<any>(null); const busy = ref('');
const o = computed(() => d.value?.order);
const open = computed(() => !!o.value && ['request', 'received', 'ready'].includes(o.value.status));
const late = computed(() => o.value?.status === 'received' && o.value.due_at && new Date(o.value.due_at) < new Date());
async function load() { try { d.value = await api.get(`/api/v1/laundry/orders/${id}`); } catch (e) { toast.error(errText(e)); } }

async function step(p: any) {
  try { const r = await api.post('/api/v1/laundry/pieces/move', { ids: [p.id] }); if (r.ready.length) toast.success(t('التذكرة كلها جهزت — اتبعتت رسالة للعميل')); await load(); } catch (e) { toast.error(errText(e)); }
}
async function allReady() {
  busy.value = 'ready';
  try { await api.post(`/api/v1/laundry/orders/${id}/ready`, {}); toast.success(t('كلها جاهزة — اتبعتت رسالة للعميل')); await load(); } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function setRack() {
  const r = await prompt({ title: t('الرف'), label: t('رقم الرف أو مكانه'), confirmLabel: t('حفظ') });
  if (r === null) return;
  try { await api.put(`/api/v1/laundry/orders/${id}`, { rack: r.trim() || null, notes: o.value.notes }); await load(); } catch (e) { toast.error(errText(e)); }
}
async function remind() {
  busy.value = 'remind';
  try { const r = await api.post(`/api/v1/laundry/orders/${id}/remind`, {}); r.sent ? toast.success(t('اتبعتت على واتساب')) : toast.info(t('الواتساب مش متوصّل أو العميل مالوش رقم')); } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}

const payOpen = ref(false); const pay = reactive({ amount: '', method: 'cash' });
function openPay() { Object.assign(pay, { amount: String(o.value.left), method: 'cash' }); payOpen.value = true; }
async function doPay() {
  busy.value = 'pay';
  try { await api.post(`/api/v1/laundry/orders/${id}/payments`, { amount: Number(pay.amount), method: pay.method }); toast.success(t('الدفعة اتسجلت')); payOpen.value = false; await load(); } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}

const registers = ref<any[]>([]); const delOpen = ref(false); const del = reactive({ register_id: '', method: 'cash' });
async function openDeliver() {
  if (!registers.value.length) { try { registers.value = (await api.get('/api/v1/pos/boot')).registers; } catch { registers.value = []; } }
  Object.assign(del, { register_id: registers.value.find((r: any) => r.open_shifts > 0)?.id || registers.value[0]?.id || '', method: 'cash' });
  delOpen.value = true;
}
async function doDeliver() {
  busy.value = 'deliver';
  try {
    const x = o.value;
    const r = await api.post(`/api/v1/laundry/orders/${id}/deliver`, { register_id: x.total > 0 ? del.register_id : null, rest: x.left > 0 ? [{ method: del.method, amount: x.left }] : [], force: x.status !== 'ready' });
    toast.success(r.sale ? t('اتسلّمت — فاتورة {0}', [r.sale.code]) : t('اتسلّمت')); delOpen.value = false; await load();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function cancel() {
  const reason = await prompt({ title: t('إلغاء التذكرة {0}؟', [o.value.code]), label: t('السبب'), confirmLabel: t('إلغاء التذكرة'), danger: true, message: o.value.paid > 0 ? t('هيرجع للعميل {0} من الدرج.', [fmtMoney(o.value.paid, cur.value)]) : '' });
  if (!reason?.trim()) return;
  try { await api.post(`/api/v1/laundry/orders/${id}/cancel`, { reason: reason.trim(), method: 'cash' }); toast.success(t('اتلغت')); await load(); } catch (e) { toast.error(errText(e)); }
}
onMounted(load);
</script>
<style>
.lo-stage{font-size:12px;padding:3px 10px;border-radius:99px;border:1px solid var(--line-strong);background:var(--tile);color:var(--ink);white-space:nowrap}
.lo-stage:hover{border-color:var(--brand);color:var(--brand)}
.lo-stage.washing{background:color-mix(in srgb,#3D8BFF 12%,var(--tile))} .lo-stage.ironing{background:var(--warn-soft)}
</style>
