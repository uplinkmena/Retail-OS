<template>
  <div class="stack lg">
    <h1 class="sh-h1">{{ $t('مدفوعاتي') }}</h1>
    <UiSkeleton v-if="loading" :lines="8" />
    <template v-else-if="d">
      <UiEmpty v-if="!d.orders.length && !d.deposits.length && !d.installments.length && !d.open.length" :title="$t('مفيش حاجة مستحقة عليك')" />

      <!-- something waiting on the shop, or on a correction from the customer -->
      <section v-for="i in d.open" :key="i.id" class="panel">
        <div class="panel-head"><h2>{{ KIND[i.kind] }} {{ i.ref_code }}</h2><UiBadge :tone="TONE[i.status]" dot>{{ STATUS[i.status] }}</UiBadge></div>
        <div class="panel-body stack">
          <UiAlert v-if="i.status === 'submitted'" tone="info">{{ $t('المحل بيتأكد من التحويل، وهنقول لك أول ما يتأكد.') }}</UiAlert>
          <UiAlert v-else-if="i.status === 'rejected'" tone="danger" :title="$t('المحل ماوصلوش التحويل')">{{ i.decision_note || '' }} {{ $t('راجع الرقم وابعت تاني.') }}</UiAlert>
          <dl class="kv">
            <dt>{{ $t('حوّل على') }}</dt><dd><strong>{{ i.instructions.label }}</strong> · <span class="mono ltr">{{ i.instructions.account }}</span></dd>
            <dt>{{ $t('المبلغ') }}</dt><dd class="num"><strong>{{ fmtMoney(i.amount, currency) }}</strong></dd>
            <template v-if="i.instructions.instructions"><dt>{{ $t('ملاحظة') }}</dt><dd>{{ i.instructions.instructions }}</dd></template>
          </dl>
          <template v-if="i.status !== 'submitted'">
            <UiField :label="$t('رقم العملية')" v-slot="x"><UiInput :id="x.id" v-model="refs[i.id]" mono dir="ltr" /></UiField>
            <div class="row" style="gap:8px;align-items:center">
              <label class="sh-card" style="cursor:pointer;padding:8px 12px">
                <input type="file" accept="image/*" style="display:none" @change="onProof(i, $event)" />
                <span class="sm">{{ i.has_proof ? $t('صورة التحويل اترفعت ✓') : $t('ارفع صورة التحويل (اختياري)') }}</span>
              </label>
            </div>
            <UiButton variant="primary" block :loading="busy === 'submit:' + i.id" :disabled="(refs[i.id] || '').trim().length < 3" @click="submit(i)">{{ $t('حوّلت — ابعت للمحل') }}</UiButton>
          </template>
        </div>
      </section>

      <section v-if="pending.length" class="panel">
        <div class="panel-head"><h2>{{ $t('مستحق عليك') }}</h2></div>
        <div class="panel-body stack">
          <div v-for="x in pending" :key="x.kind + x.id" class="sh-card row between" style="align-items:center">
            <span class="stack" style="gap:0">
              <strong>{{ KIND[x.kind] }} <span class="mono ltr">{{ x.code }}</span></strong>
              <span class="caption t-3">{{ x.sub }}</span>
            </span>
            <span class="row" style="gap:8px;align-items:center">
              <strong class="num">{{ fmtMoney(x.due, currency) }}</strong>
              <UiButton size="sm" variant="primary" :loading="busy === 'start:' + x.id" @click="choose(x)">{{ $t('ادفع') }}</UiButton>
            </span>
          </div>
        </div>
      </section>

      <UiDrawer :open="!!picking" :title="$t('حوّل على')" @close="picking = null">
        <div class="stack sm-gap">
          <button v-for="m in methods" :key="m.key" type="button" class="sh-card" style="text-align:start" @click="start(m.key)">
            <strong>{{ m.label }}</strong><span class="caption t-3 mono ltr" style="display:block">{{ m.account }}</span>
          </button>
        </div>
      </UiDrawer>
    </template>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { UiAlert, UiBadge, UiButton, UiDrawer, UiEmpty, UiField, UiInput, UiSkeleton, fmtDate, fmtMoney, toast } from '../../ui';
import { api, errText } from '../../api';
import { shop, slug } from '../store';
import { t } from '../../i18n';

const d = ref<any>(null); const loading = ref(true); const busy = ref(''); const methods = ref<any[]>([]);
const refs = reactive<Record<string, string>>({}); const picking = ref<any>(null);
const currency = computed(() => shop.value?.currency || 'EGP');
const KIND: Record<string, string> = { order: t('طلب'), appointment_deposit: t('عربون حجز'), installment: t('قسط') };
const STATUS: Record<string, string> = { pending: t('مستني تحويلك'), submitted: t('مستني تأكيد المحل'), rejected: t('محتاج مراجعة') };
const TONE: Record<string, string> = { pending: 'neutral', submitted: 'warning', rejected: 'danger' };

const pending = computed(() => {
  if (!d.value) return [];
  const openFor = new Set((d.value.open || []).map((i: any) => i.ref_id));
  return [
    ...d.value.deposits.filter((a: any) => !openFor.has(a.id)).map((a: any) => ({ kind: 'appointment_deposit', id: a.id, code: a.code, due: a.due, sub: t('ميعاد {0}', [fmtDate(a.starts_at, true)]) })),
    ...d.value.installments.filter((p: any) => !openFor.has(p.id)).map((p: any) => ({ kind: 'installment', id: p.id, code: p.code, due: p.due, sub: t('القسط المستحق دلوقتي') })),
    ...d.value.orders.filter((o: any) => !openFor.has(o.id)).map((o: any) => ({ kind: 'order', id: o.id, code: o.code, due: o.due, sub: t('طلب لسه ماتدفعش') })),
  ];
});
async function load() {
  loading.value = loading.value && !d.value;
  try {
    const [dues, m] = await Promise.all([api.get(`/api/v1/shop/${slug.value}/dues`), api.get(`/api/v1/shop/${slug.value}/payments/methods`)]);
    d.value = dues; methods.value = m.methods;
    for (const i of dues.open) if (i.reference && !refs[i.id]) refs[i.id] = i.reference;
  } catch (e) { toast.error(errText(e)); } finally { loading.value = false; }
}
function choose(x: any) { picking.value = x; }
async function start(methodKey: string) {
  const x = picking.value; picking.value = null; busy.value = `start:${x.id}`;
  try { await api.post(`/api/v1/shop/${slug.value}/payments`, { kind: x.kind, ref_id: x.id, method_key: methodKey }); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function onProof(i: any, ev: Event) {
  const file = (ev.target as HTMLInputElement).files?.[0]; if (!file) return;
  busy.value = `proof:${i.id}`;
  try { await api.upload(`/api/v1/shop/${slug.value}/payments/${i.id}/proof`, file, file.name); toast.success(t('اترفعت')); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function submit(i: any) {
  busy.value = `submit:${i.id}`;
  try { await api.post(`/api/v1/shop/${slug.value}/payments/${i.id}/submit`, { reference: (refs[i.id] || '').trim() }); toast.success(t('وصل للمحل')); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
onMounted(load);
</script>
