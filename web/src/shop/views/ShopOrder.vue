<template>
  <div class="stack lg">
    <UiSkeleton v-if="loading" :lines="10" />
    <template v-else-if="o">
      <div class="row between">
        <h1 class="sh-h1 mono ltr">{{ o.code }}</h1>
        <UiBadge :tone="TONE[o.status] || 'neutral'" dot>{{ STATUS[o.status] || o.status }}</UiBadge>
      </div>

      <UiAlert v-if="o.status === 'cancelled'" tone="danger" :title="$t('الطلب اتلغى')">{{ o.cancel_reason || '—' }}</UiAlert>
      <UiAlert v-else-if="o.status === 'ready' && o.type === 'pickup'" tone="success" :title="$t('طلبك جاهز')">
        {{ $t('قول لموظف الفرع كود الاستلام:') }} <strong class="num">{{ o.pickup_code }}</strong>
      </UiAlert>
      <UiAlert v-else-if="o.promised_at && o.status !== 'completed'" tone="info">
        {{ o.type === 'delivery' ? $t('متوقع يوصلك {0}', [fmtTime(o.promised_at)]) : $t('متوقع يجهز {0}', [fmtTime(o.promised_at)]) }}
      </UiAlert>

      <section class="panel">
        <div class="panel-body">
          <div class="sh-steps">
            <div v-for="s in steps" :key="s" class="sh-step" :class="{ on: reached(s) }">
              <i aria-hidden="true"></i>
              <div class="stack" style="gap:2px">
                <strong>{{ STATUS[s] }}</strong>
                <span v-if="stampOf(s)" class="caption t-3">{{ fmtDate(stampOf(s), true) }}</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      <div v-if="o.type === 'pickup' && canArrive" class="sh-bar">
        <UiButton variant="primary" block icon="pin" :loading="busy === 'arrived'" @click="arrived">{{ $t('أنا وصلت للفرع') }}</UiButton>
      </div>
      <p v-else-if="o.arrived_at" class="caption t-ok">{{ $t('قلنا للفرع إنك وصلت.') }}</p>

      <section class="panel">
        <div class="panel-head"><h2>{{ $t('الطلب') }}</h2></div>
        <div class="panel-body flush">
          <div v-for="l in d.lines" :key="l.id" class="p-row">
            <span class="grow"><strong class="sm">{{ l.name }}</strong></span>
            <span class="caption t-3 num">{{ fmtNum(l.qty, 2) }} ×</span>
            <span class="num">{{ fmtMoney(l.total, currency) }}</span>
          </div>
        </div>
        <div class="panel-body">
          <dl class="kv">
            <dt>{{ $t('الإجمالي') }}</dt><dd class="num"><strong>{{ fmtMoney(o.total, currency) }}</strong></dd>
            <template v-if="o.type === 'delivery' && o.address"><dt>{{ $t('العنوان') }}</dt><dd>{{ addressText(o.address) }}</dd></template>
            <template v-else-if="o.branch_name"><dt>{{ $t('الفرع') }}</dt><dd>{{ o.branch_name }}<template v-if="o.branch_address"> — {{ o.branch_address }}</template></dd></template>
            <template v-if="o.note"><dt>{{ $t('ملاحظتك') }}</dt><dd>{{ o.note }}</dd></template>
          </dl>
        </div>
      </section>

      <!-- paying before the goods arrive: the shop says which accounts, the customer says "I paid", the shop confirms -->
      <section v-if="payable" class="panel">
        <div class="panel-head"><h2>{{ o.paid ? $t('مدفوع') : $t('ادفع دلوقتي') }}</h2></div>
        <div v-if="o.paid" class="panel-body"><UiAlert tone="success">{{ $t('الطلب مدفوع بالكامل. شكرًا!') }}</UiAlert></div>
        <div v-else-if="!intent" class="panel-body stack">
          <p class="sm t-2">{{ $t('حوّل قيمة الطلب على حساب المحل وابعت لنا رقم العملية، والمحل هيأكد وصولها.') }}</p>
          <div class="stack sm-gap">
            <button v-for="m in methods" :key="m.key" type="button" class="sh-card" style="text-align:start" :disabled="busy === 'pay'" @click="startPay(m.key)">
              <strong>{{ m.label }}</strong><span class="caption t-3 mono ltr" style="display:block">{{ m.account }}</span>
            </button>
          </div>
        </div>
        <div v-else class="panel-body stack">
          <UiAlert v-if="intent.status === 'submitted'" tone="info" :title="$t('وصلنا إشعارك')">{{ $t('المحل بيتأكد من التحويل، وهنقول لك أول ما يتأكد.') }}</UiAlert>
          <UiAlert v-else-if="intent.status === 'rejected'" tone="danger" :title="$t('المحل ماوصلوش التحويل')">{{ intent.decision_note || '' }} {{ $t('راجع الرقم وابعت تاني.') }}</UiAlert>
          <UiAlert v-else-if="intent.status === 'expired'" tone="warning">{{ $t('طلب الدفع ده انتهى — اختار طريقة الدفع تاني.') }}</UiAlert>
          <dl class="kv">
            <dt>{{ $t('حوّل على') }}</dt><dd><strong>{{ intent.instructions.label }}</strong> · <span class="mono ltr">{{ intent.instructions.account }}</span></dd>
            <dt>{{ $t('المبلغ') }}</dt><dd class="num"><strong>{{ fmtMoney(intent.amount, currency) }}</strong></dd>
            <template v-if="intent.instructions.instructions"><dt>{{ $t('ملاحظة') }}</dt><dd>{{ intent.instructions.instructions }}</dd></template>
            <dt>{{ $t('رقم الطلب') }}</dt><dd class="mono ltr">{{ intent.code }}</dd>
          </dl>
          <template v-if="intent.status !== 'submitted' && intent.status !== 'expired'">
            <UiField :label="$t('رقم العملية')" :hint="$t('الرقم اللي ظهر لك بعد التحويل.')" v-slot="x"><UiInput :id="x.id" v-model="reference" mono dir="ltr" /></UiField>
            <div class="row" style="gap:8px;align-items:center">
              <label class="sh-card" style="cursor:pointer;padding:8px 12px">
                <input type="file" accept="image/*" style="display:none" @change="onProof" />
                <span class="sm">{{ intent.has_proof ? $t('صورة التحويل اترفعت ✓') : $t('ارفع صورة التحويل (اختياري)') }}</span>
              </label>
              <span v-if="busy === 'proof'" class="caption t-3">{{ $t('بيرفع…') }}</span>
            </div>
            <UiButton variant="primary" block :loading="busy === 'submit'" :disabled="reference.trim().length < 3" @click="submitPay">{{ $t('حوّلت — ابعت للمحل') }}</UiButton>
          </template>
          <UiButton v-if="intent.status === 'expired'" variant="ghost" block @click="intent = null">{{ $t('اختار طريقة تانية') }}</UiButton>
        </div>
      </section>

      <!-- rating only makes sense once it is really in their hands -->
      <section v-if="o.status === 'completed' && shop?.reviews" class="panel">
        <div class="panel-head"><h2>{{ rated ? $t('شكرًا على رأيك') : $t('الطلب عجبك؟') }}</h2></div>
        <div class="panel-body stack sm-gap">
          <div class="sh-stars" role="radiogroup" :aria-label="$t('التقييم')">
            <button v-for="n in 5" :key="n" type="button" class="sh-star" :class="{ on: n <= rating }" role="radio" :aria-checked="n === rating"
                    :aria-label="$t('{0} من 5', [n])" :disabled="rated" @click="rating = n">
              <UiIcon name="star" :size="28" />
            </button>
          </div>
          <p v-if="rated && comment" class="sm t-2">{{ comment }}</p>
          <template v-if="!rated">
            <UiTextarea v-model="comment" :rows="2" :placeholder="$t('عايز تقول حاجة؟ (اختياري)')" />
            <UiButton variant="primary" :disabled="!rating" :loading="busy === 'review'" @click="sendReview">{{ $t('ابعت التقييم') }}</UiButton>
          </template>
        </div>
      </section>

      <div class="row">
        <UiButton variant="outline" icon="refresh" :loading="busy === 'reorder'" @click="reorder">{{ $t('اطلب نفس الطلب تاني') }}</UiButton>
        <UiButton v-if="canCancel" variant="ghost" icon="close" :loading="busy === 'cancel'" @click="cancel">{{ $t('إلغاء الطلب') }}</UiButton>
      </div>
      <p v-if="!canCancel && !closed" class="caption t-3">{{ $t('الطلب بدأ يتجهز — لو محتاج تلغيه كلّم المحل{0}', [o.branch_phone ? ` على ${o.branch_phone}` : '']) }}</p>
    </template>
  </div>
</template>
<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { UiAlert, UiBadge, UiButton, UiField, UiIcon, UiInput, UiSkeleton, UiTextarea, confirm, fmtDate, fmtMoney, fmtNum, fmtTime, toast } from '../../ui';
import { api, errText } from '../../api';
import { add, clearCart, shop, slug } from '../store';
import { STATUS, STEPS, TONE } from '../status';
import { t } from '../../i18n';

const route = useRoute(); const router = useRouter();
const d = ref<any>(null); const loading = ref(true); const busy = ref('');
const o = computed(() => d.value?.order || null);
const currency = computed(() => shop.value?.currency || 'EGP');
const closed = computed(() => ['completed', 'cancelled'].includes(o.value?.status));
const canCancel = computed(() => ['placed', 'confirmed'].includes(o.value?.status));
const canArrive = computed(() => !o.value?.arrived_at && ['confirmed', 'preparing', 'ready'].includes(o.value?.status));
/** A delivery never stops at the counter, so its journey drops the collection step. */
const steps = computed(() => STEPS.filter((s) => (o.value?.type === 'delivery' ? true : s !== 'out_for_delivery')));
const reached = (s: string) => {
  const events = d.value?.events || [];
  return events.some((e: any) => e.status === s) || (s === 'completed' && o.value?.status === 'completed');
};
const stampOf = (s: string) => (d.value?.events || []).find((e: any) => e.status === s)?.at || null;
function addressText(a: any) {
  return [a.street, a.building ? t('عمارة {0}', [a.building]) : null, a.floor ? t('الدور {0}', [a.floor]) : null, a.flat ? t('شقة {0}', [a.flat]) : null, a.landmark].filter(Boolean).join('، ');
}

/* ---------- rating ---------- */
const rating = ref(0); const comment = ref(''); const rated = ref(false);

/* ---- paying before the goods arrive ---- */
const methods = ref<any[]>([]); const intent = ref<any>(null); const reference = ref('');
const payable = computed(() => !!o.value && !closed.value && (methods.value.length > 0 || !!intent.value || o.value.paid));
async function loadPay() {
  try {
    const r = await api.get(`/api/v1/shop/${slug.value}/payments/methods`);
    methods.value = r.allow?.orders ? r.methods : [];
    const mine = await api.get(`/api/v1/shop/${slug.value}/payments`);
    intent.value = (mine.items || []).find((i: any) => i.ref_id === route.params.id && !['cancelled'].includes(i.status)) || null;
    if (intent.value?.reference) reference.value = intent.value.reference;
  } catch { methods.value = []; /* the shop does not take payment this way; the panel stays hidden */ }
}
async function startPay(methodKey: string) {
  busy.value = 'pay';
  try { intent.value = await api.post(`/api/v1/shop/${slug.value}/payments`, { kind: 'order', ref_id: route.params.id, method_key: methodKey }); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function onProof(ev: Event) {
  const file = (ev.target as HTMLInputElement).files?.[0]; if (!file || !intent.value) return;
  busy.value = 'proof';
  try { intent.value = await api.upload(`/api/v1/shop/${slug.value}/payments/${intent.value.id}/proof`, file, file.name); toast.success(t('اترفعت')); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function submitPay() {
  busy.value = 'submit';
  try { intent.value = await api.post(`/api/v1/shop/${slug.value}/payments/${intent.value.id}/submit`, { reference: reference.value.trim() }); toast.success(t('وصل للمحل')); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
/** A rating already given is shown back, not asked for again. */
function loadReview() {
  const r = d.value?.review;
  rated.value = !!r;
  rating.value = r?.rating ?? 0;
  comment.value = r?.comment || '';
}
async function sendReview() {
  busy.value = 'review';
  try {
    const r = await api.post(`/api/v1/shop/${slug.value}/reviews`, { subject: 'order', order_id: route.params.id, rating: rating.value, comment: comment.value.trim() || null });
    rated.value = true;
    toast.success(r.message);
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}

async function load() {
  loading.value = true;
  try { d.value = await api.get(`/api/v1/shop/${slug.value}/orders/${route.params.id}`); loadReview(); loadPay(); }
  catch (e) { toast.error(errText(e)); } finally { loading.value = false; }
}
async function arrived() {
  busy.value = 'arrived';
  try { await api.post(`/api/v1/shop/${slug.value}/orders/${route.params.id}/arrived`); toast.success(t('قلنا للفرع إنك وصلت')); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function cancel() {
  if (!(await confirm({ title: t('إلغاء الطلب'), message: t('متأكد إنك عايز تلغي الطلب ده؟'), confirmLabel: t('الغي'), danger: true }))) return;
  busy.value = 'cancel';
  try { await api.post(`/api/v1/shop/${slug.value}/orders/${route.params.id}/cancel`, {}); toast.success(t('اتلغى')); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function reorder() {
  busy.value = 'reorder';
  try {
    const r = await api.post(`/api/v1/shop/${slug.value}/orders/${route.params.id}/reorder`, {});
    clearCart();
    for (const l of r.lines) add({ variant_id: l.variant_id, name: l.name, price: l.price }, Number(l.qty));
    if (r.dropped.length) toast.info(t('مش متاح دلوقتي: {0}', [r.dropped.join('، ')]));
    router.push(`/s/${slug.value}/cart`);
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
load();
</script>
<style>
.sh-stars{display:flex;gap:6px}
.sh-star{color:var(--line-strong);padding:2px}
.sh-star.on{color:var(--warn)}
.sh-star:disabled{cursor:default}
</style>
