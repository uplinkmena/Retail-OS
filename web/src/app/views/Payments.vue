<template>
  <div class="stack lg">
    <PageHeader :title="$t('المدفوعات الإلكترونية')" :description="$t('تحويلات العملاء اللي مستنية حد يتأكد منها في البنك ويقول «وصلت».')" />

    <UiSkeleton v-if="loading" :lines="6" />
    <template v-else-if="d">
      <UiAlert v-if="!d.settings.enabled" tone="warning" :title="$t('الدفع الإلكتروني مقفول')">{{ $t('شغّله وحدّد حساباتك في الإعدادات تحت عشان العملاء يقدروا يدفعوا قبل ما يوصلوا.') }}</UiAlert>
      <UiAlert v-else-if="d.waiting.count" tone="info">{{ $t('{0} تحويل مستني تأكيد بإجمالي {1}', [d.waiting.count, fmtMoney(d.waiting.amount, currency)]) }}</UiAlert>

      <section class="panel">
        <div class="panel-head">
          <h2>{{ $t('الطلبات') }}</h2>
          <UiSelect v-model="f.status" :options="statusOptions" style="min-width:170px" @update:modelValue="load" />
        </div>
        <div class="panel-body flush">
          <UiEmpty v-if="!d.items.length" :title="$t('مفيش تحويلات')" />
          <UiTable v-else :columns="cols" :rows="d.items" row-key="id" clickable @row-click="open">
            <template #cell-code="{ row }"><span class="stack" style="gap:0"><strong class="mono ltr">{{ row.code }}</strong><span class="caption t-3">{{ KIND[row.kind] }} · {{ row.ref_code }}</span></span></template>
            <template #cell-customer="{ row }"><span class="sm">{{ row.customer_name || '—' }}</span></template>
            <template #cell-amount="{ row }"><span class="num"><strong>{{ fmtMoney(row.amount, row.currency) }}</strong></span><span class="caption t-3"> · {{ row.instructions?.label || row.method_key }}</span></template>
            <template #cell-reference="{ row }"><span class="mono ltr sm">{{ row.reference || '—' }}</span><UiBadge v-if="row.has_proof" tone="neutral" style="margin-inline-start:6px">{{ $t('صورة') }}</UiBadge></template>
            <template #cell-status="{ row }"><UiBadge :tone="TONE[row.status]" dot>{{ STATUS[row.status] }}</UiBadge></template>
            <template #cell-at="{ row }"><span class="sm t-3">{{ fmtDate(row.submitted_at || row.created_at, true) }}</span></template>
          </UiTable>
        </div>
      </section>

      <section v-if="can('settings.manage')" class="panel">
        <div class="panel-head"><h2>{{ $t('الإعدادات') }}</h2></div>
        <div class="panel-body stack">
          <UiSwitch v-model="s.enabled" :label="$t('اقبل الدفع قبل الاستلام')" :hint="$t('العميل بيحوّل على حساب من الحسابات دي ويبعت رقم العملية، وحد من الموظفين بيأكد.')" />
          <div class="form-grid">
            <UiField :label="$t('طلب الدفع بينتهي بعد (ساعات)')" v-slot="x"><UiInput :id="x.id" v-model.number="s.expire_hours" type="number" min="1" max="168" /></UiField>
          </div>
          <div class="row" style="gap:16px;flex-wrap:wrap">
            <UiSwitch v-model="s.allow_orders" :label="$t('الطلبات')" />
            <UiSwitch v-model="s.allow_deposits" :label="$t('عربون الحجز')" />
            <UiSwitch v-model="s.allow_installments" :label="$t('الأقساط')" />
          </div>
          <div class="stack sm-gap">
            <span class="label">{{ $t('الحسابات اللي العميل بيحوّل عليها') }}</span>
            <div v-for="(m, i) in s.methods" :key="i" class="panel" style="padding:12px">
              <div class="form-grid">
                <UiField :label="$t('الاسم')" v-slot="x"><UiInput :id="x.id" v-model="m.label" :placeholder="$t('مثلاً: إنستا باي')" /></UiField>
                <UiField :label="$t('الحساب / الرقم')" v-slot="x"><UiInput :id="x.id" v-model="m.account" mono dir="ltr" placeholder="shop@instapay" /></UiField>
                <UiField :label="$t('تعليمات (اختياري)')" v-slot="x"><UiInput :id="x.id" v-model="m.instructions" :placeholder="$t('اكتب رقم الطلب في الملاحظة')" /></UiField>
              </div>
              <div class="row" style="gap:8px;margin-top:8px">
                <UiSwitch v-model="m.enabled" :label="$t('شغّال')" />
                <UiButton size="sm" variant="ghost" @click="s.methods.splice(i, 1)">{{ $t('احذف') }}</UiButton>
              </div>
            </div>
            <UiButton variant="ghost" icon="plus" :disabled="s.methods.length >= 6" @click="s.methods.push({ key: 'm' + Date.now().toString(36), label: '', account: '', instructions: '', enabled: true })">{{ $t('ضيف حساب') }}</UiButton>
          </div>
          <div class="row"><UiButton variant="primary" :loading="busy === 'save'" @click="save">{{ $t('حفظ') }}</UiButton></div>
        </div>
      </section>
    </template>

    <UiDrawer :open="!!sel" :title="sel ? sel.code : ''" :subtitle="sel ? `${KIND[sel.kind]} · ${sel.ref_code || ''}` : ''" width="560px" @close="sel = null">
      <div v-if="sel" class="stack">
        <dl class="kv">
          <dt>{{ $t('العميل') }}</dt><dd>{{ sel.customer_name || '—' }}<span v-if="sel.customer_phone" class="t-3 mono ltr"> · {{ sel.customer_phone }}</span></dd>
          <dt>{{ $t('المبلغ') }}</dt><dd class="num"><strong>{{ fmtMoney(sel.amount, sel.currency) }}</strong></dd>
          <dt>{{ $t('على حساب') }}</dt><dd>{{ sel.instructions?.label }} · <span class="mono ltr">{{ sel.instructions?.account }}</span></dd>
          <dt>{{ $t('رقم العملية') }}</dt><dd class="mono ltr">{{ sel.reference || '—' }}</dd>
          <dt v-if="sel.note">{{ $t('ملاحظة العميل') }}</dt><dd v-if="sel.note">{{ sel.note }}</dd>
          <dt>{{ $t('الحالة') }}</dt><dd><UiBadge :tone="TONE[sel.status]" dot>{{ STATUS[sel.status] }}</UiBadge><span v-if="sel.decision_note" class="t-3"> · {{ sel.decision_note }}</span></dd>
        </dl>
        <img v-if="sel.has_proof" :src="`/api/v1/payments/${sel.id}/proof`" :alt="$t('صورة التحويل')" style="max-width:100%;border-radius:var(--r-md);border:1px solid var(--line)" />
        <UiAlert v-if="sel.status === 'submitted'" tone="warning">{{ $t('اتأكد من البنك أو المحفظة الأول: الرقم والمبلغ. التأكيد هنا بيحسب الفلوس واصلة.') }}</UiAlert>
        <div v-if="sel.status === 'submitted' && can('payment.confirm')" class="row" style="gap:8px">
          <UiButton variant="primary" :loading="busy === 'confirm'" @click="decide('confirm')">{{ $t('وصلت — أكّد') }}</UiButton>
          <UiButton variant="ghost" :loading="busy === 'reject'" @click="decide('reject')">{{ $t('ماوصلتش — ارفض') }}</UiButton>
        </div>
        <div class="stack sm-gap">
          <span class="label">{{ $t('السجل') }}</span>
          <div v-for="(e, i) in sel.events" :key="i" class="caption t-3">{{ fmtDate(e.at, true) }} · {{ EVENT[e.kind] || e.kind }} · {{ e.actor_label || e.actor_type }}<template v-if="e.data?.reason"> — {{ e.data.reason }}</template></div>
        </div>
      </div>
    </UiDrawer>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiAlert, UiBadge, UiButton, UiDrawer, UiEmpty, UiField, UiInput, UiSelect, UiSkeleton, UiSwitch, UiTable, fmtDate, fmtMoney, prompt, toast } from '../../ui';
import { api, errText, qs as query } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';

const d = ref<any>(null); const loading = ref(true); const busy = ref(''); const sel = ref<any>(null);
const f = reactive({ status: 'submitted' });
const s = reactive<any>({ enabled: false, expire_hours: 24, allow_orders: true, allow_deposits: true, allow_installments: false, methods: [] });
const currency = computed(() => me.value?.tenant?.currency || 'EGP');

const KIND: Record<string, string> = { order: t('طلب'), appointment_deposit: t('عربون حجز'), installment: t('قسط') };
const STATUS: Record<string, string> = { pending: t('مستني العميل'), submitted: t('مستني تأكيد'), confirmed: t('اتأكد'), rejected: t('مرفوض'), expired: t('انتهى'), cancelled: t('اتلغى') };
const TONE: Record<string, string> = { pending: 'neutral', submitted: 'warning', confirmed: 'success', rejected: 'danger', expired: 'neutral', cancelled: 'neutral' };
const EVENT: Record<string, string> = { created: t('اتطلب'), submitted: t('العميل قال إنه دفع'), resubmitted: t('العميل بعت تاني'), confirmed: t('اتأكد'), rejected: t('اترفض'), expired: t('انتهى') };
const cols = [
  { key: 'code', label: t('الطلب') }, { key: 'customer', label: t('العميل'), width: '150px' }, { key: 'amount', label: t('المبلغ'), width: '190px' },
  { key: 'reference', label: t('رقم العملية'), width: '190px' }, { key: 'status', label: t('الحالة'), width: '130px' }, { key: 'at', label: t('امتى'), width: '160px' },
];
const statusOptions = computed(() => [{ value: '', label: t('الكل') }, ...Object.entries(STATUS).map(([value, label]) => ({ value, label }))]);

async function load() {
  loading.value = loading.value && !d.value;
  try {
    d.value = await api.get('/api/v1/payments' + query({ status: f.status || undefined, limit: 50 }));
    Object.assign(s, JSON.parse(JSON.stringify(d.value.settings)));
  } catch (e) { toast.error(errText(e)); } finally { loading.value = false; }
}
async function open(row: any) { try { sel.value = await api.get(`/api/v1/payments/${row.id}`); } catch (e) { toast.error(errText(e)); } }
async function decide(what: 'confirm' | 'reject') {
  let body: any = {};
  if (what === 'reject') { const reason = await prompt({ title: t('ليه مرفوض؟'), message: t('العميل هيشوف السبب ده ويقدر يبعت تاني.'), label: t('السبب'), danger: true }); if (!reason) return; body = { reason }; }
  busy.value = what;
  try { sel.value = { ...sel.value, ...(await api.post(`/api/v1/payments/${sel.value.id}/${what}`, body)) }; toast.success(what === 'confirm' ? t('اتأكدت') : t('اترفضت')); await load(); sel.value = await api.get(`/api/v1/payments/${sel.value.id}`); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function save() {
  busy.value = 'save';
  try { await api.put('/api/v1/payments/settings', { ...s, methods: s.methods.map((m: any) => ({ ...m, instructions: m.instructions || null })) }); toast.success(t('اتحفظ')); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
onMounted(load);
</script>
