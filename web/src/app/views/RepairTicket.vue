<template>
  <div class="stack lg">
    <PageHeader :title="d?.repair?.code || $t('تذكرة صيانة')" :description="d?.repair?.device || ''">
      <template #status><UiBadge v-if="d" :tone="REPAIR_TONE[d.repair.status]" dot>{{ REPAIR_STATUS[d.repair.status] }}</UiBadge></template>
      <template #actions>
        <template v-if="d && canManage">
          <UiButton v-if="d.repair.status === 'waiting_approval'" variant="primary" icon="check" @click="answerOpen = true">{{ $t('رد العميل') }}</UiButton>
          <UiButton v-if="canQuote" icon="edit" @click="openQuote">{{ d.repair.quote_amount === null ? $t('تشخيص وسعر') : $t('عدّل التشخيص') }}</UiButton>
          <UiButton v-if="canDeliver" variant="primary" icon="package" @click="deliverOpen = true">{{ $t('تسليم وحساب') }}</UiButton>
          <UiMenu v-if="open" :items="moreItems" align="end"><template #trigger><UiButton icon="dots" :aria-label="$t('إجراءات أخرى')" /></template></UiMenu>
        </template>
      </template>
    </PageHeader>

    <UiError v-if="error" @retry="load" />
    <UiSkeleton v-else-if="loading" :lines="8" />
    <template v-else-if="d">
      <UiAlert v-if="d.repair.status === 'waiting_approval'" tone="warning" :title="$t('مستني موافقة العميل')">
        {{ $t('السعر {0} — محدش يفتح الجهاز قبل ما العميل يوافق.', [fmtMoney(d.repair.quote_amount, currency)]) }}
      </UiAlert>
      <UiAlert v-if="d.repair.approved_at" tone="success" :title="$t('العميل وافق')">
        {{ $t('{0} · {1}', [d.repair.approved_by || '—', fmtDate(d.repair.approved_at, true)]) }}
      </UiAlert>
      <UiAlert v-if="d.repair.declined_at" tone="danger" :title="$t('العميل رفض')">{{ fmtDate(d.repair.declined_at, true) }}</UiAlert>

      <div class="rt-grid">
        <div class="stack lg">
          <section class="panel">
            <div class="panel-head"><h2>{{ $t('الجهاز') }}</h2></div>
            <div class="panel-body">
              <dl class="kv">
                <dt>{{ $t('الجهاز') }}</dt><dd>{{ d.repair.device }}</dd>
                <dt>{{ $t('الـIMEI') }}</dt><dd class="mono ltr">{{ d.repair.imei || '—' }}</dd>
                <dt>{{ $t('العطل') }}</dt><dd>{{ d.repair.fault }}</dd>
                <template v-if="d.repair.diagnosis"><dt>{{ $t('التشخيص') }}</dt><dd>{{ d.repair.diagnosis }}</dd></template>
                <template v-if="d.repair.accessories"><dt>{{ $t('دخل معاه') }}</dt><dd>{{ d.repair.accessories }}</dd></template>
                <template v-if="d.repair.unlock_note"><dt>{{ $t('كلمة السر') }}</dt><dd class="mono ltr">{{ d.repair.unlock_note }}</dd></template>
              </dl>
            </div>
          </section>

          <section class="panel">
            <div class="panel-head">
              <h2>{{ $t('القطع') }}</h2>
              <UiButton v-if="canManage && open" size="sm" icon="plus" @click="partOpen = true">{{ $t('ضيف قطعة') }}</UiButton>
            </div>
            <div class="panel-body flush">
              <p v-if="!d.parts.length" class="p-row caption t-3">{{ $t('مفيش قطع على التذكرة دي. القطع بتخرج من المخزن وقت التسليم مش وقت ما تتكتب.') }}</p>
              <div v-for="p in d.parts" :key="p.id" class="p-row">
                <span class="grow">
                  <strong class="sm">{{ p.name }}</strong><br>
                  <span class="caption t-3">{{ fmtNum(p.qty, 3) }} × {{ fmtMoney(p.unit_price, currency) }}<template v-if="p.taken_at"> · {{ $t('خرجت من المخزن') }}</template></span>
                </span>
                <span class="num">{{ fmtMoney(Number(p.qty) * Number(p.unit_price), currency) }}</span>
                <UiButton v-if="canManage && open && !p.taken_at" size="sm" variant="ghost" icon="trash" :aria-label="$t('شيل')" @click="dropPart(p)" />
              </div>
            </div>
            <div class="panel-foot">
              <span class="t-2">{{ $t('قطع {0} · أجرة {1}', [fmtMoney(d.repair.parts_total, currency), fmtMoney(d.repair.labour_amount, currency)]) }}</span>
              <strong class="num">{{ fmtMoney(Number(d.repair.parts_total) + Number(d.repair.labour_amount), currency) }}</strong>
            </div>
          </section>

          <section class="panel">
            <div class="panel-head"><h2>{{ $t('اللي حصل') }}</h2></div>
            <div class="panel-body flush">
              <div v-for="(e, i) in d.events" :key="i" class="p-row">
                <span class="grow">
                  <strong class="sm">{{ REPAIR_STATUS[e.status] || EXTRA[e.status] || e.status }}</strong>
                  <template v-if="e.note"><br><span class="caption t-2">{{ e.note }}</span></template><br>
                  <span class="caption t-3">{{ e.actor_label || '—' }} · {{ fmtDate(e.at, true) }}</span>
                </span>
              </div>
            </div>
          </section>
        </div>

        <aside class="stack lg">
          <section class="panel">
            <div class="panel-head"><h2>{{ $t('العميل') }}</h2></div>
            <div class="panel-body">
              <dl class="kv">
                <dt>{{ $t('الاسم') }}</dt><dd>{{ d.repair.customer_name || d.repair.customer_label }}</dd>
                <dt>{{ $t('التليفون') }}</dt><dd class="mono ltr">{{ d.repair.phone || '—' }}</dd>
                <dt>{{ $t('الفرع') }}</dt><dd>{{ d.repair.branch_name }}</dd>
                <dt>{{ $t('الفني') }}</dt><dd>{{ d.repair.technician_name || '—' }}</dd>
                <dt>{{ $t('استلمناه') }}</dt><dd>{{ fmtDate(d.repair.created_at, true) }}</dd>
                <template v-if="d.repair.delivered_at"><dt>{{ $t('اتسلّم') }}</dt><dd>{{ fmtDate(d.repair.delivered_at, true) }}</dd></template>
                <template v-if="d.repair.sale_code"><dt>{{ $t('الفاتورة') }}</dt><dd class="mono ltr">{{ d.repair.sale_code }}</dd></template>
                <dt>{{ $t('الضمان بعد الإصلاح') }}</dt><dd>{{ d.repair.warranty_days ? $t('{0} يوم', [d.repair.warranty_days]) : '—' }}</dd>
              </dl>
            </div>
          </section>
          <section v-if="d.warranties.length" class="panel">
            <div class="panel-head"><h2>{{ $t('الضمان') }}</h2></div>
            <div class="panel-body flush">
              <div v-for="w in d.warranties" :key="w.id" class="p-row">
                <span class="grow"><strong class="sm mono ltr">{{ w.code }}</strong><br><span class="caption t-3">{{ $t('لحد {0}', [fmtDate(w.ends_on)]) }}</span></span>
                <UiBadge :tone="w.status === 'active' ? 'success' : 'neutral'">{{ w.status === 'active' ? $t('ساري') : $t('انتهى') }}</UiBadge>
              </div>
            </div>
          </section>
        </aside>
      </div>
    </template>

    <UiModal :open="quoteOpen" :title="$t('التشخيص والسعر')" @close="quoteOpen = false">
      <div class="stack">
        <UiAlert tone="info">{{ $t('أول ما تحفظ، العميل هيوصله التشخيص والسعر على واتساب ويستنى رده.') }}</UiAlert>
        <UiField :label="$t('التشخيص')" required v-slot="x"><UiTextarea :id="x.id" v-model="quote.diagnosis" :rows="3" /></UiField>
        <div class="form-grid">
          <UiField :label="$t('السعر الكلي')" required v-slot="x"><UiInput :id="x.id" v-model.number="quote.quote_amount" type="number" min="0" inputmode="decimal" /></UiField>
          <UiField :label="$t('منه أجرة')" :hint="$t('الباقي قطع بتضيفها تحت.')" v-slot="x"><UiInput :id="x.id" v-model.number="quote.labour_amount" type="number" min="0" inputmode="decimal" /></UiField>
          <UiField :label="$t('الضمان (يوم)')" v-slot="x"><UiInput :id="x.id" v-model.number="quote.warranty_days" type="number" min="0" /></UiField>
        </div>
        <UiField :label="$t('ملاحظة للعميل')" v-slot="x"><UiInput :id="x.id" v-model="quote.quote_note" /></UiField>
      </div>
      <template #footer>
        <UiButton variant="primary" :loading="busy === 'quote'" :disabled="quote.diagnosis.trim().length < 2" @click="saveQuote">{{ $t('ابعت للعميل') }}</UiButton>
        <UiButton variant="ghost" @click="quoteOpen = false">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>

    <UiModal :open="answerOpen" :title="$t('رد العميل على السعر')" @close="answerOpen = false">
      <div class="stack">
        <UiAlert tone="info">{{ $t('بنسجّل رد العميل بالوقت وباسم اللي أخده، عشان يفضل واضح إنه وافق قبل ما حد يفتح الجهاز.') }}</UiAlert>
        <UiField :label="$t('مين قال')" v-slot="x"><UiInput :id="x.id" v-model="answer.by" :placeholder="d?.repair?.customer_label" /></UiField>
        <UiField :label="$t('ملاحظة')" v-slot="x"><UiInput :id="x.id" v-model="answer.note" /></UiField>
      </div>
      <template #footer>
        <UiButton variant="primary" :loading="busy === 'answer'" @click="submitAnswer(true)">{{ $t('وافق') }}</UiButton>
        <UiButton variant="danger" :loading="busy === 'answer'" @click="submitAnswer(false)">{{ $t('رفض') }}</UiButton>
      </template>
    </UiModal>

    <UiModal :open="partOpen" :title="$t('قطعة غيار')" @close="partOpen = false">
      <div class="stack">
        <ItemPicker @pick="pickPart" />
        <div v-if="part.variant_id" class="form-grid">
          <UiField :label="$t('الصنف')" v-slot="x"><UiInput :id="x.id" :model-value="part.name" disabled /></UiField>
          <UiField :label="$t('الكمية')" v-slot="x"><UiInput :id="x.id" v-model.number="part.qty" type="number" min="1" /></UiField>
          <UiField :label="$t('سعر البيع')" v-slot="x"><UiInput :id="x.id" v-model.number="part.unit_price" type="number" min="0" step="0.01" /></UiField>
        </div>
      </div>
      <template #footer>
        <UiButton variant="primary" :loading="busy === 'part'" :disabled="!part.variant_id" @click="addPart">{{ $t('ضيف') }}</UiButton>
        <UiButton variant="ghost" @click="partOpen = false">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>

    <UiModal :open="deliverOpen" :title="$t('تسليم وحساب')" @close="deliverOpen = false">
      <div v-if="d" class="stack">
        <UiAlert tone="info">{{ $t('القطع هتخرج من المخزن دلوقتي، والفاتورة هتتقفل، والضمان هيبدأ من النهارده.') }}</UiAlert>
        <dl class="kv">
          <dt>{{ $t('قطع') }}</dt><dd class="num">{{ fmtMoney(d.repair.parts_total, currency) }}</dd>
          <dt>{{ $t('أجرة') }}</dt><dd class="num">{{ fmtMoney(d.repair.labour_amount, currency) }}</dd>
          <dt><strong>{{ $t('المطلوب') }}</strong></dt><dd class="num"><strong>{{ fmtMoney(dueNow, currency) }}</strong></dd>
        </dl>
        <UiField v-if="dueNow > 0" :label="$t('طريقة الدفع')" v-slot="x"><UiSelect :id="x.id" v-model="deliver.method" :options="methodOptions" /></UiField>
        <UiField :label="$t('ملاحظة')" v-slot="x"><UiInput :id="x.id" v-model="deliver.note" /></UiField>
      </div>
      <template #footer>
        <UiButton variant="primary" :loading="busy === 'deliver'" @click="submitDeliver">{{ $t('سلّم الجهاز') }}</UiButton>
        <UiButton variant="ghost" @click="deliverOpen = false">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import ItemPicker from '../components/ItemPicker.vue';
import { UiAlert, UiBadge, UiButton, UiError, UiField, UiInput, UiMenu, UiModal, UiSelect, UiSkeleton, UiTextarea, confirm, fmtDate, fmtMoney, fmtNum, prompt, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { REPAIR_STATUS, REPAIR_TONE } from '../services';

const EXTRA: Record<string, string> = { part_added: t('اتضافت قطعة'), part_removed: t('اتشالت قطعة') };
const route = useRoute();
const d = ref<any>(null); const loading = ref(true); const error = ref(false); const busy = ref('');
const quoteOpen = ref(false); const answerOpen = ref(false); const partOpen = ref(false); const deliverOpen = ref(false);
const quote = reactive<any>({ diagnosis: '', quote_amount: 0, labour_amount: 0, warranty_days: 30, quote_note: '' });
const answer = reactive<any>({ by: '', note: '' });
const part = reactive<any>({ variant_id: '', name: '', qty: 1, unit_price: 0 });
const deliver = reactive<any>({ method: 'cash', note: '' });

const currency = computed(() => me.value?.tenant.currency || 'EGP');
const canManage = computed(() => can('repair.manage'));
const open = computed(() => d.value && !['delivered', 'cancelled'].includes(d.value.repair.status));
const canQuote = computed(() => d.value && ['received', 'diagnosing', 'repairing', 'waiting_approval'].includes(d.value.repair.status));
const canDeliver = computed(() => d.value && ['ready', 'declined', 'irreparable'].includes(d.value.repair.status));
const dueNow = computed(() => (d.value ? Math.round((Number(d.value.repair.parts_total) + Number(d.value.repair.labour_amount)) * 100) / 100 : 0));
const methodOptions = computed(() => [{ value: 'cash', label: t('كاش') }, { value: 'card', label: t('كارت') }, { value: 'wallet', label: t('محفظة') }, { value: 'transfer', label: t('تحويل') }, { value: 'credit', label: t('على الحساب') }]);
const moreItems = computed(() => {
  const s = d.value?.repair.status;
  const go = (status: string, label: string, icon: string) => ({ label, icon, action: () => move(status) });
  const out: any[] = [];
  if (['received', 'waiting_approval'].includes(s)) out.push(go('diagnosing', t('تحت الفحص'), 'search'));
  if (['approved', 'received', 'diagnosing'].includes(s)) out.push(go('repairing', t('بيتصلّح'), 'tool'));
  if (['repairing', 'declined', 'irreparable'].includes(s)) out.push(go('ready', t('جاهز للتسليم'), 'check'));
  if (['received', 'diagnosing', 'repairing', 'approved'].includes(s)) out.push(go('irreparable', t('مايتصلّحش'), 'ban'));
  out.push({ sep: true }, { label: t('إلغاء التذكرة'), icon: 'trash', danger: true, action: () => move('cancelled') });
  return out;
});

async function load() {
  loading.value = true; error.value = false;
  try { d.value = await api.get(`/api/v1/repairs/${route.params.id}`); }
  catch { error.value = true; } finally { loading.value = false; }
}
function openQuote() {
  const r = d.value.repair;
  Object.assign(quote, {
    diagnosis: r.diagnosis || '', quote_amount: Number(r.quote_amount || 0),
    labour_amount: Number(r.labour_amount || 0), warranty_days: Number(r.warranty_days || 0), quote_note: r.quote_note || '',
  });
  quoteOpen.value = true;
}
async function saveQuote() {
  busy.value = 'quote';
  try {
    d.value = await api.post(`/api/v1/repairs/${route.params.id}/quote`, {
      diagnosis: quote.diagnosis.trim(), quote_amount: Number(quote.quote_amount) || 0,
      labour_amount: Number(quote.labour_amount) || 0, warranty_days: Number(quote.warranty_days) || 0,
      quote_note: quote.quote_note.trim() || null,
    });
    quoteOpen.value = false; toast.success(t('اتبعت للعميل'));
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function submitAnswer(approved: boolean) {
  busy.value = 'answer';
  try {
    d.value = await api.post(`/api/v1/repairs/${route.params.id}/answer`, { approved, by: answer.by.trim() || null, note: answer.note.trim() || null });
    answerOpen.value = false; toast.success(approved ? t('اتسجل إنه وافق') : t('اتسجل إنه رفض'));
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
function pickPart(item: any) {
  Object.assign(part, { variant_id: item.variant_id, name: item.variant_name ? `${item.name} — ${item.variant_name}` : item.name, qty: 1, unit_price: Number(item.price || 0) });
}
async function addPart() {
  busy.value = 'part';
  try {
    d.value = await api.post(`/api/v1/repairs/${route.params.id}/parts`, { variant_id: part.variant_id, qty: Number(part.qty) || 1, unit_price: Number(part.unit_price) || 0 });
    partOpen.value = false; Object.assign(part, { variant_id: '', name: '', qty: 1, unit_price: 0 });
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function dropPart(p: any) {
  if (!(await confirm({ title: t('شيل القطعة'), message: p.name, confirmLabel: t('شيل'), danger: true }))) return;
  try { d.value = await api.del(`/api/v1/repairs/${route.params.id}/parts/${p.id}`); }
  catch (e) { toast.error(errText(e)); }
}
async function move(status: string) {
  if (status === 'cancelled') {
    const reason = await prompt({ title: t('إلغاء التذكرة'), label: t('السبب'), confirmLabel: t('إلغاء'), danger: true });
    if (!reason) return;
    try { d.value = await api.post(`/api/v1/repairs/${route.params.id}/status`, { status, note: reason }); } catch (e) { toast.error(errText(e)); }
    return;
  }
  try { d.value = await api.post(`/api/v1/repairs/${route.params.id}/status`, { status }); }
  catch (e) { toast.error(errText(e)); }
}
async function submitDeliver() {
  busy.value = 'deliver';
  try {
    const r = await api.post(`/api/v1/repairs/${route.params.id}/deliver`, {
      payments: dueNow.value > 0 ? [{ method: deliver.method, amount: dueNow.value }] : [], note: deliver.note.trim() || null,
    });
    d.value = r; deliverOpen.value = false;
    toast.success(r.sale ? t('اتسلّم — فاتورة {0}', [r.sale.code]) : t('اتسلّم'));
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
watch(() => route.params.id, load);
load();
</script>
<style>
.rt-grid{display:grid;gap:16px;grid-template-columns:minmax(0,1fr) 320px;align-items:start}
@media (max-width:900px){.rt-grid{grid-template-columns:minmax(0,1fr)}}
</style>
