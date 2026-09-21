<template>
  <div class="stack lg">
    <PageHeader :title="isNew ? $t('طلب شراء جديد') : po?.code || $t('طلب شراء')" :description="isNew ? $t('اختار المورد والمخزن، وضيف الأصناف — أو خلّي النظام يقترح عليك الناقص.') : po?.supplier_name || ''">
      <template #status><UiBadge v-if="po" :tone="PO_TONE[po.status]" dot>{{ PO_STATUS[po.status] || po.status }}</UiBadge></template>
      <template #actions>
        <template v-if="isDraft">
          <UiButton variant="primary" icon="send" :loading="busy === 'send'" :disabled="!lines.length" @click="send()">{{ $t('ابعت للمورد') }}</UiButton>
          <UiButton icon="check" :loading="busy === 'save'" :disabled="!canSave" @click="save()">{{ $t('حفظ كمسودة') }}</UiButton>
        </template>
        <template v-else-if="po">
          <UiButton v-if="canReceive" variant="primary" icon="package" @click="openReceive">{{ $t('استلام') }}</UiButton>
          <UiButton v-if="po.status === 'sent' && canBuy" icon="phone" @click="answerOpen = true">{{ $t('سجّل رد المورد') }}</UiButton>
          <UiButton v-if="po.status === 'sent' && canBuy" variant="outline" icon="send" :loading="busy === 'send'" @click="send(true)">{{ $t('ابعت تاني') }}</UiButton>
          <UiMenu v-if="canClose" :items="moreItems" align="end"><template #trigger><UiButton icon="dots" :aria-label="$t('إجراءات أخرى')" /></template></UiMenu>
        </template>
      </template>
    </PageHeader>

    <UiError v-if="error" @retry="load" />
    <UiSkeleton v-else-if="loading" :lines="8" />
    <template v-else>
      <UiAlert v-if="link" tone="success" :title="$t('اللينك اتبعت')">
        <div class="stack sm-gap">
          <span>{{ messaged ? $t('الطلب وصل المورد على واتساب. ده نفس اللينك لو حبيت تبعته بإيدك:') : $t('الواتساب مش مربوط أو المورد مالوش رقم — ابعتله اللينك ده بإيدك:') }}</span>
          <UiCopy :value="link" />
        </div>
      </UiAlert>
      <UiAlert v-if="po?.supplier_note" tone="info" :title="$t('رد المورد')">{{ po.supplier_note }}</UiAlert>

      <div class="pe-grid">
        <section class="panel">
          <div class="panel-head">
            <h2>{{ $t('الأصناف') }}</h2>
            <span v-if="lines.length" class="caption t-3">{{ $t('{0} سطر', [lines.length]) }}</span>
          </div>
          <div class="panel-body stack">
            <template v-if="isDraft">
              <ItemPicker :exclude="lines.map((l) => l.variant_id)" @pick="addLine" />
              <div class="row">
                <UiButton size="sm" variant="outline" icon="sparkle" :loading="busy === 'suggest'" :disabled="!form.supplier_id" @click="fillSuggestions">{{ $t('اقترح الناقص') }}</UiButton>
                <span class="caption t-3">{{ $t('بيجيب الأصناف اللي وصلت حد إعادة الطلب من المورد ده.') }}</span>
              </div>
            </template>
            <UiEmpty v-if="!lines.length" icon="box" :title="$t('مفيش أصناف')" :text="isDraft ? $t('ابحث فوق بالاسم أو امسح الباركود.') : ''" />
            <div v-for="(l, i) in lines" :key="l.variant_id + i" class="pe-line">
              <div class="hstack">
                <ProductThumb :src="l.thumb" :name="l.name" size="sm" />
                <span class="grow stack" style="gap:0">
                  <strong class="sm">{{ l.name }}</strong>
                  <span class="caption t-3 mono ltr">{{ l.supplier_sku || l.sku || '—' }}</span>
                </span>
                <span v-if="!isDraft" class="stack" style="gap:0;text-align:end">
                  <span class="num">{{ fmtMoney(Number(l.qty) * Number(l.unit_cost), currency) }}</span>
                  <span class="caption t-3">{{ fmtNum(l.qty, 3) }} × {{ fmtMoney(l.unit_cost, currency) }}</span>
                </span>
                <UiButton v-if="isDraft" size="sm" variant="ghost" icon="trash" :aria-label="$t('حذف السطر')" @click="lines.splice(i, 1)" />
              </div>
              <div v-if="isDraft" class="pe-fields">
                <UiField :label="$t('الكمية')" required v-slot="x"><UiInput :id="x.id" v-model.number="l.qty" type="number" min="0" :step="l.allows_decimal ? '0.001' : '1'" /></UiField>
                <UiField :label="$t('سعر الوحدة')" v-slot="x"><UiInput :id="x.id" v-model.number="l.unit_cost" type="number" min="0" step="0.01" /></UiField>
                <UiField :label="$t('كود المورد')" v-slot="x"><UiInput :id="x.id" v-model="l.supplier_sku" mono /></UiField>
                <UiField :label="$t('ملاحظة')" v-slot="x"><UiInput :id="x.id" v-model="l.note" /></UiField>
              </div>
              <div v-else class="pe-state">
                <span class="caption t-3">{{ $t('اتطلب') }} <strong class="num">{{ fmtNum(l.qty, 3) }}</strong></span>
                <span class="caption" :class="l.qty_confirmed === null ? 't-3' : Number(l.qty_confirmed) >= Number(l.qty) ? 't-ok' : 't-bad'">
                  {{ $t('وافق على') }} <strong class="num">{{ l.qty_confirmed === null ? '—' : fmtNum(l.qty_confirmed, 3) }}</strong>
                </span>
                <span class="caption" :class="Number(l.qty_received) >= Number(l.qty) ? 't-ok' : 't-3'">
                  {{ $t('وصل') }} <strong class="num">{{ fmtNum(l.qty_received, 3) }}</strong>
                </span>
                <span v-if="l.supplier_note" class="caption t-3">· {{ l.supplier_note }}</span>
              </div>
            </div>
          </div>
          <div v-if="lines.length" class="panel-foot">
            <span class="t-2">{{ $t('إجمالي الطلب') }}</span>
            <strong class="num">{{ fmtMoney(draftTotal, currency) }}</strong>
          </div>
        </section>

        <aside class="stack lg">
          <section class="panel">
            <div class="panel-head"><h2>{{ $t('بيانات الطلب') }}</h2></div>
            <div class="panel-body stack">
              <UiField :label="$t('المورد')" required v-slot="x"><UiSelect :id="x.id" v-model="form.supplier_id" :options="supplierOptions" :disabled="!isNew" /></UiField>
              <UiField :label="$t('المخزن اللي هيستلم')" required v-slot="x"><UiSelect :id="x.id" v-model="form.warehouse_id" :options="whOptions" :disabled="!isDraft" /></UiField>
              <UiField :label="$t('التاريخ المطلوب')" v-slot="x"><UiInput :id="x.id" v-model="form.expected_on" type="date" :disabled="!isDraft" /></UiField>
              <UiField :label="$t('ملاحظة للمورد')" v-slot="x"><UiTextarea :id="x.id" v-model="form.note" :rows="2" :placeholder="$t('محتاجينها الصبح')" :disabled="!isDraft" /></UiField>
              <dl v-if="po" class="kv">
                <dt>{{ $t('اتطلب') }}</dt><dd class="num">{{ fmtMoney(po.total, currency) }}</dd>
                <!-- nobody outside has answered a draft, so there is nothing promised or received to show yet -->
                <template v-if="po.status !== 'draft'">
                  <dt>{{ $t('وافق على') }}</dt><dd class="num">{{ po.responded_at ? fmtMoney(po.confirmed_total, currency) : '—' }}</dd>
                  <dt>{{ $t('اللي وصل') }}</dt><dd class="num">{{ fmtMoney(po.received_total, currency) }}</dd>
                </template>
                <template v-if="po.sent_at"><dt>{{ $t('اتبعت') }}</dt><dd>{{ fmtDate(po.sent_at, true) }}</dd></template>
                <template v-if="po.responded_at"><dt>{{ $t('رد') }}</dt><dd>{{ fmtDate(po.responded_at, true) }}</dd></template>
                <dt>{{ $t('أنشأه') }}</dt><dd>{{ po.created_by_name || '—' }}</dd>
              </dl>
            </div>
          </section>

          <section v-if="events.length" class="panel">
            <div class="panel-head"><h2>{{ $t('اللي حصل') }}</h2></div>
            <div class="panel-body flush">
              <div v-for="(e, i) in events" :key="i" class="p-row">
                <span class="grow">
                  <strong class="sm" :class="e.source === 'supplier' ? 't-brand' : ''">{{ PO_STATUS[e.status] || (e.status === 'note' ? $t('ملاحظة') : e.status) }}</strong>
                  <span v-if="e.source === 'supplier'" class="caption t-3"> — {{ $t('من المورد') }}</span>
                  <template v-if="e.note"><br><span class="caption t-2">{{ e.note }}</span></template><br>
                  <span class="caption t-3">{{ e.actor_label || '—' }} · {{ fmtDate(e.at, true) }}<template v-if="e.data?.value"> · {{ $t('بقيمة {0}', [fmtMoney(e.data.value, currency)]) }}</template></span>
                </span>
              </div>
            </div>
          </section>
        </aside>
      </div>
    </template>

    <UiModal :open="receiveOpen" :title="$t('استلام بضاعة')" width="720px" @close="receiveOpen = false">
      <div class="stack">
        <UiAlert tone="info">{{ $t('اكتب اللي وصل فعلًا. اللي هيتسجل هيدخل المخزن ويتحسب فاتورة على حساب المورد.') }}</UiAlert>
        <div v-for="r in receipt" :key="r.line_id" class="pe-line">
          <div class="hstack">
            <span class="grow stack" style="gap:0">
              <strong class="sm">{{ r.name }}</strong>
              <span class="caption t-3">{{ $t('فاضل {0}', [fmtNum(r.remaining, 3)]) }}<template v-if="r.qty_confirmed !== null"> · {{ $t('وافق على {0}', [fmtNum(r.qty_confirmed, 3)]) }}</template></span>
            </span>
            <UiButton size="sm" variant="ghost" @click="r.qty = r.remaining">{{ $t('الكل') }}</UiButton>
          </div>
          <div class="pe-fields">
            <UiField :label="$t('الكمية')" v-slot="x"><UiInput :id="x.id" v-model.number="r.qty" type="number" min="0" :max="r.remaining" :step="r.allows_decimal ? '0.001' : '1'" /></UiField>
            <UiField :label="$t('سعر الوحدة')" v-slot="x"><UiInput :id="x.id" v-model.number="r.unit_cost" type="number" min="0" step="0.01" /></UiField>
            <template v-if="r.track_expiry">
              <UiField :label="$t('رقم التشغيلة')" v-slot="x"><UiInput :id="x.id" v-model="r.batch_no" /></UiField>
              <UiField :label="$t('تاريخ الانتهاء')" v-slot="x"><UiInput :id="x.id" v-model="r.expires_on" type="date" /></UiField>
            </template>
          </div>
          <div v-if="r.serial_kind !== 'none'" class="stack sm-gap">
            <span class="label">{{ r.serial_kind === 'imei' ? $t('أرقام IMEI') : $t('الأرقام التسلسلية') }}</span>
            <ChipsInput v-model="r.serials" :placeholder="$t('امسح أو اكتب الرقم واضغط Enter')" />
            <span class="caption t-3">{{ $t('الكمية بتتحسب من عدد الأرقام: {0}', [r.serials.length]) }}</span>
          </div>
        </div>
        <div class="form-grid">
          <UiField :label="$t('رقم فاتورة المورد')" v-slot="x"><UiInput :id="x.id" v-model="receiveForm.reference" mono /></UiField>
          <UiField :label="$t('ملاحظة')" v-slot="x"><UiInput :id="x.id" v-model="receiveForm.note" /></UiField>
        </div>
        <UiSwitch v-model="receiveForm.bill" :label="$t('احسبها على حساب المورد')" />
        <div class="row between">
          <span class="t-2">{{ $t('قيمة الاستلام') }}</span>
          <strong class="num">{{ fmtMoney(receiveTotal, currency) }}</strong>
        </div>
      </div>
      <template #footer>
        <UiButton variant="primary" :loading="busy === 'receive'" :disabled="receiveTotal <= 0 && !receiptHasQty" @click="submitReceive">{{ $t('تسجيل الاستلام') }}</UiButton>
        <UiButton variant="ghost" @click="receiveOpen = false">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>

    <UiModal :open="answerOpen" :title="$t('رد المورد')" width="620px" @close="answerOpen = false">
      <div class="stack">
        <UiAlert tone="info">{{ $t('لو المورد رد بالتليفون، سجّل رده هنا. الرد بيتسجل باسمك عشان يفضل واضح إنه اتكتب من جوه.') }}</UiAlert>
        <UiField :label="$t('الرد')" v-slot="x">
          <UiSelect :id="x.id" v-model="answer.action" :options="answerOptions" />
        </UiField>
        <div v-if="answer.action === 'amend'" class="stack sm-gap">
          <div v-for="a in answerLines" :key="a.id" class="row between">
            <span class="grow sm">{{ a.name }} <span class="caption t-3">({{ $t('اتطلب {0}', [fmtNum(a.qty, 3)]) }})</span></span>
            <UiInput v-model.number="a.qty_confirmed" type="number" min="0" :max="a.qty" style="max-width:120px" />
          </div>
        </div>
        <UiField :label="$t('كلام المورد')" v-slot="x"><UiTextarea :id="x.id" v-model="answer.note" :rows="2" /></UiField>
      </div>
      <template #footer>
        <UiButton variant="primary" :loading="busy === 'answer'" @click="submitAnswer">{{ $t('تسجيل') }}</UiButton>
        <UiButton variant="ghost" @click="answerOpen = false">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import ItemPicker from '../components/ItemPicker.vue';
import ProductThumb from '../components/ProductThumb.vue';
import ChipsInput from '../components/ChipsInput.vue';
import { UiAlert, UiBadge, UiButton, UiCopy, UiEmpty, UiError, UiField, UiInput, UiMenu, UiModal, UiSelect, UiSkeleton, UiSwitch, UiTextarea, confirm, fmtDate, fmtMoney, fmtNum, prompt, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { PO_STATUS, PO_TONE } from '../purchases';

const route = useRoute(); const router = useRouter();
const isNew = computed(() => route.params.id === 'new');
const loading = ref(true); const error = ref(false); const busy = ref('');
const po = ref<any>(null); const lines = ref<any[]>([]); const events = ref<any[]>([]);
const suppliers = ref<any[]>([]); const warehouses = ref<any[]>([]);
const link = ref(''); const messaged = ref(false);
const receiveOpen = ref(false); const answerOpen = ref(false);
const receipt = ref<any[]>([]); const answerLines = ref<any[]>([]);
const form = reactive<any>({ supplier_id: '', warehouse_id: '', expected_on: '', note: '' });
const receiveForm = reactive<any>({ reference: '', note: '', bill: true });
const answer = reactive<any>({ action: 'confirm', note: '' });

const currency = computed(() => me.value?.tenant.currency || 'EGP');
const canBuy = computed(() => can('purchase.request'));
const canClose = computed(() => can('purchase.approve') && po.value && !['received', 'closed', 'cancelled'].includes(po.value.status));
const isDraft = computed(() => (isNew.value || po.value?.status === 'draft') && canBuy.value);
const canReceive = computed(() => canBuy.value && po.value && ['sent', 'confirmed', 'receiving'].includes(po.value.status));
const canSave = computed(() => !!form.supplier_id && !!form.warehouse_id && lines.value.length > 0);
const draftTotal = computed(() => Math.round(lines.value.reduce((n, l) => n + Number(l.qty || 0) * Number(l.unit_cost || 0), 0) * 100) / 100);
const receiveTotal = computed(() => Math.round(receipt.value.reduce((n, r) => n + qtyOf(r) * Number(r.unit_cost || 0), 0) * 100) / 100);
const receiptHasQty = computed(() => receipt.value.some((r) => qtyOf(r) > 0));
const supplierOptions = computed(() => suppliers.value.map((s: any) => ({ value: s.id, label: s.name })));
const whOptions = computed(() => warehouses.value.map((w: any) => ({ value: w.id, label: w.branch_name ? `${w.name} — ${w.branch_name}` : w.name })));
const answerOptions = computed(() => [
  { value: 'confirm', label: t('وافق على كل حاجة') },
  { value: 'amend', label: t('وافق على جزء') },
  { value: 'decline', label: t('اعتذر') },
]);
const moreItems = computed(() => [
  { label: t('اقفل الطلب'), icon: 'check', action: closeOrder },
  { label: t('إلغاء الطلب'), icon: 'ban', danger: true, action: cancelOrder },
]);
/** A serialised item is received piece by piece: the numbers typed in are the quantity. */
function qtyOf(r: any): number {
  return r.serial_kind !== 'none' ? r.serials.length : Number(r.qty || 0);
}
function addLine(item: any, qty = 1) {
  lines.value.push({
    variant_id: item.variant_id, name: item.variant_name ? `${item.name} — ${item.variant_name}` : item.name,
    thumb: item.thumb, sku: item.sku, allows_decimal: item.allows_decimal,
    qty, unit_cost: item.cost ?? 0, supplier_sku: '', note: '',
  });
}
async function fillSuggestions() {
  busy.value = 'suggest';
  try {
    const r = await api.get(`/api/v1/purchase-suggestions?supplier_id=${form.supplier_id}&warehouse_id=${form.warehouse_id}`);
    const have = new Set(lines.value.map((l) => l.variant_id));
    let added = 0;
    for (const s of r.items) {
      if (have.has(s.variant_id)) continue;
      lines.value.push({ variant_id: s.variant_id, name: s.name, sku: s.sku, allows_decimal: true, qty: s.suggested, unit_cost: s.cost, supplier_sku: s.supplier_sku || '', note: '' });
      added++;
    }
    toast[added ? 'success' : 'info'](added ? t('اتضاف {0} صنف', [added]) : t('مفيش حاجة ناقصة من المورد ده'));
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
function payload() {
  return {
    supplier_id: form.supplier_id, warehouse_id: form.warehouse_id,
    expected_on: form.expected_on || null, note: form.note.trim() || null,
    lines: lines.value.map((l) => ({ variant_id: l.variant_id, qty: Number(l.qty), unit_cost: Number(l.unit_cost) || 0, supplier_sku: l.supplier_sku || null, note: l.note || null })),
  };
}
async function save(): Promise<string | null> {
  busy.value = 'save';
  try {
    const body = payload();
    const r = isNew.value
      ? await api.post('/api/v1/purchase-orders', body)
      : await api.put(`/api/v1/purchase-orders/${po.value.id}/lines`, { expected_on: body.expected_on, note: body.note, lines: body.lines });
    apply(r);
    toast.success(t('اتحفظ'));
    if (isNew.value) await router.replace(`/purchases/${r.order.id}`);
    return r.order.id;
  } catch (e) { toast.error(errText(e)); return null; } finally { busy.value = ''; }
}
async function send(resend = false) {
  const id = isNew.value || po.value?.status === 'draft' ? await save() : po.value.id;
  if (!id) return;
  busy.value = 'send';
  try {
    const r = await api.post(`/api/v1/purchase-orders/${id}/send`, { resend });
    apply(r); link.value = r.link; messaged.value = r.messaged;
    toast.success(r.messaged ? t('الطلب راح للمورد على واتساب') : t('الطلب اتسجل — انسخ اللينك وابعته'));
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
function openReceive() {
  receipt.value = lines.value
    .filter((l) => Number(l.qty_received) < Number(l.qty))
    .map((l) => ({
      line_id: l.id, name: l.name, allows_decimal: l.allows_decimal, track_expiry: l.track_expiry, serial_kind: l.serial_kind || 'none',
      qty_confirmed: l.qty_confirmed === null ? null : Number(l.qty_confirmed),
      remaining: Math.round((Number(l.qty) - Number(l.qty_received)) * 1000) / 1000,
      qty: 0, unit_cost: Number(l.unit_cost), batch_no: '', expires_on: '', serials: [] as string[],
    }));
  Object.assign(receiveForm, { reference: '', note: '', bill: true });
  receiveOpen.value = true;
}
async function submitReceive() {
  busy.value = 'receive';
  try {
    const r = await api.post(`/api/v1/purchase-orders/${po.value.id}/receive`, {
      reference: receiveForm.reference.trim() || null, note: receiveForm.note.trim() || null, bill: receiveForm.bill,
      lines: receipt.value.filter((x) => qtyOf(x) > 0).map((x) => ({
        line_id: x.line_id, qty: qtyOf(x), unit_cost: Number(x.unit_cost) || 0,
        batch_no: x.batch_no || null, expires_on: x.expires_on || null, serials: x.serials,
      })),
    });
    apply(r); receiveOpen.value = false;
    toast.success(t('اتسجل استلام بـ {0}', [fmtMoney(r.received_value, currency.value)]));
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function submitAnswer() {
  busy.value = 'answer';
  try {
    const r = await api.post(`/api/v1/purchase-orders/${po.value.id}/answer`, {
      action: answer.action, note: answer.note.trim() || null,
      lines: answer.action === 'amend' ? answerLines.value.map((a) => ({ id: a.id, qty_confirmed: Number(a.qty_confirmed) || 0 })) : [],
    });
    apply(r); answerOpen.value = false; toast.success(t('اتسجل'));
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function cancelOrder() {
  const reason = await prompt({ title: t('إلغاء الطلب'), label: t('السبب'), confirmLabel: t('إلغاء الطلب'), danger: true });
  if (!reason) return;
  try { apply(await api.post(`/api/v1/purchase-orders/${po.value.id}/cancel`, { reason })); toast.success(t('اتلغى')); }
  catch (e) { toast.error(errText(e)); }
}
async function closeOrder() {
  if (!(await confirm({ title: t('اقفل الطلب'), message: t('اللي وصل هو اللي فيه، والباقي مش جاي.'), confirmLabel: t('اقفل') }))) return;
  try { apply(await api.post(`/api/v1/purchase-orders/${po.value.id}/close`, { reason: t('اتقفل يدوي') })); toast.success(t('اتقفل')); }
  catch (e) { toast.error(errText(e)); }
}
function apply(r: any) {
  po.value = r.order;
  events.value = r.events || [];
  lines.value = (r.lines || []).map((l: any) => ({ ...l, qty: Number(l.qty), unit_cost: Number(l.unit_cost), allows_decimal: true }));
  answerLines.value = lines.value.map((l: any) => ({ id: l.id, name: l.name, qty: Number(l.qty), qty_confirmed: Number(l.qty) }));
  Object.assign(form, {
    supplier_id: r.order.supplier_id, warehouse_id: r.order.warehouse_id,
    expected_on: r.order.expected_on ? String(r.order.expected_on).slice(0, 10) : '', note: r.order.note || '',
  });
}
async function load() {
  loading.value = true; error.value = false;
  try {
    const [sup, meta] = await Promise.all([api.get('/api/v1/suppliers?status=active&limit=200'), api.get('/api/v1/inventory/meta')]);
    suppliers.value = sup.items; warehouses.value = meta.warehouses;
    if (isNew.value) {
      form.supplier_id = String(route.query.supplier || '') || suppliers.value[0]?.id || '';
      form.warehouse_id = warehouses.value[0]?.id || '';
    } else {
      apply(await api.get(`/api/v1/purchase-orders/${route.params.id}`));
    }
  } catch { error.value = true; } finally { loading.value = false; }
}
watch(() => route.params.id, load);
load();
</script>
<style>
.pe-grid{display:grid;gap:16px;grid-template-columns:minmax(0,1fr) 320px;align-items:start}
.pe-line{border:1px solid var(--line);border-radius:var(--r-md);padding:12px;display:flex;flex-direction:column;gap:10px}
.pe-fields{display:grid;gap:10px;grid-template-columns:repeat(auto-fit,minmax(min(100%,130px),1fr))}
.pe-state{display:flex;flex-wrap:wrap;gap:12px;align-items:center}
@media (max-width:900px){.pe-grid{grid-template-columns:minmax(0,1fr)}}
</style>
