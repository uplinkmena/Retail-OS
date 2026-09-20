<template>
  <UiDrawer :open="!!customerId" :title="c?.name || $t('العميل')" width="720px" @close="$emit('close')">
    <UiSkeleton v-if="loading" :lines="10" />
    <div v-else-if="c" class="stack lg">
      <div class="hstack">
        <span class="cu-av" aria-hidden="true">{{ c.name.charAt(0) }}</span>
        <div class="stack grow" style="gap:4px">
          <div class="hstack">
            <span class="caption t-3 mono ltr">{{ c.code }}</span>
            <span v-if="c.phone" class="sm mono ltr">{{ c.phone }}</span>
            <UiBadge :tone="c.status === 'blocked' ? 'danger' : 'success'">{{ c.status === 'blocked' ? $t('موقوف') : $t('نشط') }}</UiBadge>
          </div>
          <div v-if="c.tags?.length" class="row"><span v-for="tg in c.tags" :key="tg" class="chip">{{ tg }}</span></div>
        </div>
        <UiButton v-if="canWa && !editing" size="sm" icon="whatsapp" @click="waOpen = true">{{ $t('واتساب') }}</UiButton>
        <UiButton v-if="can('customer.manage') && !editing" size="sm" icon="edit" @click="openEdit">{{ $t('تعديل') }}</UiButton>
      </div>

      <form v-if="editing" class="stack" @submit.prevent="save" novalidate>
        <div class="form-grid">
          <UiField :label="$t('الاسم')" required v-slot="x"><UiInput :id="x.id" v-model="form.name" autocomplete="off" /></UiField>
          <UiField :label="$t('التليفون')" :hint="$t('بيه الكاشير بيلاقيه، ومينفعش يتكرر لعميلين.')" v-slot="x"><UiInput :id="x.id" v-model="form.phone" mono inputmode="tel" /></UiField>
          <UiField :label="$t('البريد')" v-slot="x"><UiInput :id="x.id" v-model="form.email" mono type="email" /></UiField>
          <UiField :label="$t('العنوان')" v-slot="x"><UiInput :id="x.id" v-model="form.address" /></UiField>
          <UiField :label="$t('وسوم')" :hint="$t('افصل بينهم بفاصلة: جملة، مطعم، توصيل.')" v-slot="x"><UiInput :id="x.id" v-model="form.tags" /></UiField>
          <UiField v-if="canCredit" :label="$t('الحد الائتماني')" :hint="$t('أقصى مبلغ ياخده آجل. 0 يعني مفيش آجل خالص.')" v-slot="x"><UiInput :id="x.id" v-model="form.credit_limit" type="number" inputmode="decimal" /></UiField>
          <UiField :label="$t('الحالة')" :hint="$t('الموقوف مش هيقدر يشتري من الكاشير.')" v-slot="x"><UiSelect :id="x.id" v-model="form.status" :options="statusOptions" /></UiField>
        </div>
        <UiField :label="$t('ملاحظة')" v-slot="x"><UiTextarea :id="x.id" v-model="form.note" :rows="2" /></UiField>
        <UiAlert v-if="formErr" tone="danger">{{ formErr }}</UiAlert>
        <div class="row">
          <UiButton variant="primary" :loading="busy" :disabled="!form.name.trim()" @click="save">{{ $t('حفظ التعديلات') }}</UiButton>
          <UiButton variant="ghost" @click="editing = false">{{ $t('إلغاء') }}</UiButton>
        </div>
      </form>

      <template v-else>
        <div class="grid auto-4">
          <UiStat :label="$t('عدد الفواتير')" :value="fmtNum(c.orders_count)" />
          <UiStat :label="$t('إجمالي المشتريات')" :value="fmtMoney(c.total_spent, currency)" />
          <template v-if="creditOn">
            <UiStat :label="$t('المستحق')" :value="fmtMoney(c.balance, currency)" :tone="bal > 0 ? 'warning' : 'neutral'" />
            <UiStat :label="$t('الحد الائتماني')" :value="fmtMoney(c.credit_limit, currency)" :hint="Number(c.credit_limit) > 0 ? $t('لسه قدامه {0}', [fmtMoney(Math.max(0, Number(c.credit_limit) - bal), currency)]) : $t('مفيش بيع بالآجل')" />
          </template>
        </div>

        <UiAlert v-if="creditOn && bal > 0" tone="warning" :title="$t('عليه {0}', [fmtMoney(bal, currency)])">
          <div class="stack sm-gap">{{ $t('الكاش اللي تحصّله والوردية مفتوحة بيتحسب في الدرج مع كاش اليوم.') }}
            <UiButton v-if="canCredit" size="sm" variant="primary" class="self-start" icon="cash" @click="openPay">{{ $t('تحصيل') }}</UiButton></div>
        </UiAlert>

        <section v-if="creditOn" class="panel">
          <div class="panel-head">
            <h2>{{ $t('دفتر الحساب') }}</h2>
            <UiButton v-if="canCredit" size="sm" variant="ghost" icon="sliders" @click="openAdjust">{{ $t('تسوية يدوية') }}</UiButton>
          </div>
          <div class="panel-body flush">
            <p v-if="!d.ledger?.length" class="cu-none caption t-3">{{ $t('مفيش حركة على الحساب') }}</p>
            <div v-for="e in d.ledger" :key="e.id" class="p-row">
              <span class="grow">
                <strong class="sm">{{ LEDGER_KINDS[e.kind] || e.kind }}</strong>
                <span v-if="e.method" class="caption t-3"> · {{ METHODS[e.method] || e.method }}</span>
                <span v-if="e.note" class="caption t-3"> — {{ e.note }}</span><br>
                <span class="caption t-3">{{ fmtRel(e.at) }}<template v-if="e.actor_label"> · {{ e.actor_label }}</template></span>
              </span>
              <span class="num pm" :class="Number(e.amount) > 0 ? 't-bad' : 't-ok'">{{ fmtSigned(e.amount) }}</span>
              <span class="caption t-3 num">{{ fmtMoney(e.balance_after, currency) }}</span>
            </div>
          </div>
        </section>

        <section class="panel">
          <div class="panel-head"><h2>{{ $t('آخر المشتريات') }}</h2><span class="caption t-3">{{ $t('{0} فاتورة', [d.sales?.length || 0]) }}</span></div>
          <div class="panel-body flush">
            <p v-if="!d.sales?.length" class="cu-none caption t-3">{{ $t('لسه مشتراش حاجة.') }}</p>
            <div v-for="s in d.sales" :key="s.id" class="p-row">
              <span class="grow">
                <strong class="sm mono ltr">{{ s.code }}</strong>
                <UiBadge v-if="s.kind === 'return'" tone="warning" style="margin-inline-start:6px">{{ $t('مرتجع') }}</UiBadge><br>
                <span class="caption t-3">{{ fmtDate(s.completed_at, true) }} · {{ $t('{0} صنف', [s.lines_count]) }}<template v-if="Number(s.credit_total) > 0"> · {{ $t('منها آجل {0}', [fmtMoney(s.credit_total, currency)]) }}</template></span>
              </span>
              <span class="num pm" :class="{ 't-bad': s.kind === 'return' }">{{ s.kind === 'return' ? neg(s.total) : fmtMoney(s.total, currency) }}</span>
            </div>
          </div>
        </section>

        <section v-if="canWa" class="panel">
          <div class="panel-head">
            <h2>{{ $t('رسايل الواتساب') }}</h2>
            <UiButton size="sm" variant="ghost" icon="send" @click="waOpen = true">{{ $t('ابعت رسالة') }}</UiButton>
          </div>
          <div class="panel-body flush">
            <p v-if="!msgs.length" class="cu-none caption t-3">{{ $t('مفيش رسايل اتبعتت للعميل ده.') }}</p>
            <div v-for="m in msgs" :key="m.id" class="p-row">
              <span class="grow stack" style="gap:2px;min-width:0">
                <strong class="sm">{{ L({ ar: m.event_ar, en: m.event_en }) }}</strong>
                <span class="caption t-3">{{ fmtRel(m.created_at) }}<template v-if="m.doc_code"> · <span class="mono ltr">{{ m.doc_code }}</span></template></span>
              </span>
              <UiBadge :tone="WA_TONE[m.status] || 'neutral'" dot>{{ WA_STATUS[m.status] || m.status }}</UiBadge>
            </div>
          </div>
        </section>

        <section v-if="d.top?.length" class="panel">
          <div class="panel-head"><h2>{{ $t('بيشتري دايمًا') }}</h2></div>
          <div class="panel-body flush">
            <div v-for="(p, i) in d.top" :key="p.name + i" class="p-row">
              <span class="grow"><strong class="sm">{{ p.name }}</strong></span>
              <span class="caption t-3 num">{{ $t('كمية {0}', [fmtNum(p.qty, 2)]) }}</span>
              <span class="num">{{ fmtMoney(p.total, currency) }}</span>
            </div>
          </div>
        </section>
      </template>
    </div>

    <SendWhatsApp :open="waOpen" :events="waEvents" :customer-id="customerId" @close="waOpen = false" @sent="loadMessages" />

    <UiModal :open="payOpen" :title="$t('تحصيل من العميل')" size="sm" @close="payOpen = false">
      <div class="stack">
        <UiField :label="$t('المبلغ')" required :hint="$t('عليه {0} دلوقتي، ومينفعش تحصّل أكتر من كده.', [fmtMoney(bal, currency)])" v-slot="x"><UiInput :id="x.id" v-model="pay.amount" type="number" inputmode="decimal" /></UiField>
        <UiField :label="$t('طريقة الدفع')" v-slot="x"><UiSelect :id="x.id" v-model="pay.method" :options="methodOptions" /></UiField>
        <UiField :label="$t('ملاحظة')" v-slot="x"><UiInput :id="x.id" v-model="pay.note" /></UiField>
      </div>
      <template #footer>
        <UiButton variant="primary" :loading="busy" :disabled="!(Number(pay.amount) > 0)" @click="collect">{{ $t('تحصيل') }}</UiButton>
        <UiButton variant="ghost" @click="payOpen = false">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>

    <UiModal :open="adjOpen" :title="$t('تسوية يدوية')" size="sm" @close="adjOpen = false">
      <div class="stack">
        <p class="sm t-2">{{ $t('التسوية بتتسجل باسمك في دفتر الحساب. الموجب بيزوّد اللي عليه، والسالب بيقلّله.') }}</p>
        <UiField :label="$t('المبلغ')" required v-slot="x"><UiInput :id="x.id" v-model="adj.amount" type="number" inputmode="decimal" /></UiField>
        <UiField :label="$t('النوع')" v-slot="x"><UiSelect :id="x.id" v-model="adj.kind" :options="adjKindOptions" /></UiField>
        <UiField :label="$t('السبب')" required :hint="$t('اكتب سبب واضح، 3 حروف على الأقل.')" v-slot="x"><UiInput :id="x.id" v-model="adj.note" /></UiField>
      </div>
      <template #footer>
        <UiButton variant="primary" :loading="busy" :disabled="!Number(adj.amount) || adj.note.trim().length < 3" @click="saveAdjust">{{ $t('تسجيل التسوية') }}</UiButton>
        <UiButton variant="ghost" @click="adjOpen = false">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>
  </UiDrawer>
</template>
<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { UiDrawer, UiModal, UiButton, UiBadge, UiStat, UiAlert, UiField, UiInput, UiSelect, UiTextarea, UiSkeleton, fmtMoney, fmtNum, fmtDate, fmtRel, fmtSigned, toast } from '../../ui';
import SendWhatsApp from './SendWhatsApp.vue';
import { api, errText, qs } from '../../api';
import { me, can, hasModule } from '../session';
import { L, t } from '../../i18n';

const props = defineProps<{ customerId: string | null }>();
const emit = defineEmits(['close', 'changed']);
const d = ref<any>(null); const loading = ref(false); const busy = ref(false);
const c = computed<any>(() => d.value?.customer || null);
const currency = computed(() => me.value?.tenant.currency || 'EGP');
const bal = computed(() => Number(c.value?.balance || 0));
/** The server drops balance from the row when this user may not see the credit book. */
const creditOn = computed(() => !!c.value && c.value.balance !== undefined && hasModule('credit_accounts'));
const canCredit = computed(() => can('customer.credit') && hasModule('credit_accounts'));
/** A return keeps a positive total on the row; the list shows it as money going back out. */
const neg = (v: any) => '−' + fmtMoney(v, currency.value);

const WA_STATUS: Record<string, string> = { queued: t('مستنية'), sending: t('بتتبعت'), sent: t('اتبعتت'), delivered: t('وصلت'), read: t('اتقرت'), failed: t('فشلت'), cancelled: t('اتلغت') };
const WA_TONE: Record<string, any> = { queued: 'warning', sending: 'info', sent: 'primary', delivered: 'success', read: 'success', failed: 'danger', cancelled: 'neutral' };

const LEDGER_KINDS: Record<string, string> = { sale: t('فاتورة آجل'), payment: t('تحصيل'), refund: t('رد مبلغ'), adjustment: t('تسوية'), opening: t('رصيد افتتاحي') };
const METHODS: Record<string, string> = { cash: t('كاش'), card: t('كارت'), wallet: t('محفظة'), transfer: t('تحويل') };
const methodOptions = Object.entries(METHODS).map(([value, label]) => ({ value, label }));
const adjKindOptions = [{ value: 'opening', label: t('رصيد افتتاحي') }, { value: 'adjustment', label: t('تسوية') }];
const statusOptions = [{ value: 'active', label: t('نشط') }, { value: 'blocked', label: t('موقوف') }];

async function load() {
  if (!props.customerId) { d.value = null; editing.value = false; msgs.value = []; return; }
  loading.value = true; editing.value = false;
  try { d.value = await api.get(`/api/v1/customers/${props.customerId}`); }
  catch (e) { toast.error(errText(e)); } finally { loading.value = false; }
  if (canWa.value) await loadMessages();
}

// ---- whatsapp
const waOpen = ref(false); const msgs = ref<any[]>([]);
const canWa = computed(() => hasModule('whatsapp') && can('campaign.send') && !!c.value?.phone);
/** Only the messages a person may choose for a customer: a receipt goes out with its sale, not from here. */
const waEvents = computed(() => (bal.value > 0 && creditOn.value ? ['credit_reminder', 'customer_welcome'] : ['customer_welcome']));
async function loadMessages() {
  try { msgs.value = (await api.get('/api/v1/whatsapp/messages' + qs({ customer_id: props.customerId, limit: 8 }))).items; }
  catch { msgs.value = []; }
}

// ---- edit
const editing = ref(false); const formErr = ref('');
const form = reactive({ name: '', phone: '', email: '', address: '', note: '', tags: '', credit_limit: '' as string | number, status: 'active' });
/** Tags are typed on one line and split on either comma. */
function parseTags(s: string) { return s.split(/[,،]/).map((x) => x.trim()).filter(Boolean); }
function openEdit() {
  const v = c.value; formErr.value = '';
  Object.assign(form, {
    name: v.name, phone: v.phone || '', email: v.email || '', address: v.address || '', note: v.note || '',
    tags: (v.tags || []).join('، '), credit_limit: v.credit_limit ?? '', status: v.status,
  });
  editing.value = true;
}
async function save() {
  if (!form.name.trim()) return;
  formErr.value = ''; busy.value = true;
  const body: any = {
    name: form.name.trim(), phone: form.phone.trim() || null, email: form.email.trim() || null,
    address: form.address.trim() || null, note: form.note.trim() || null, tags: parseTags(form.tags), status: form.status,
  };
  // only send the limit when this user may set it, so a save never wipes it
  if (canCredit.value) body.credit_limit = Number(form.credit_limit) || 0;
  try {
    await api.put(`/api/v1/customers/${props.customerId}`, body);
    toast.success(t('تم حفظ بيانات العميل'));
    editing.value = false; await load(); emit('changed');
  } catch (e) { formErr.value = errText(e); } finally { busy.value = false; }
}

// ---- credit book
const payOpen = ref(false); const adjOpen = ref(false);
const pay = reactive({ amount: '' as string | number, method: 'cash', note: '' });
const adj = reactive({ amount: '' as string | number, kind: 'adjustment', note: '' });
function openPay() { pay.amount = bal.value; pay.method = 'cash'; pay.note = ''; payOpen.value = true; }
function openAdjust() { adj.amount = ''; adj.kind = 'adjustment'; adj.note = ''; adjOpen.value = true; }
async function collect() {
  busy.value = true;
  try {
    await api.post(`/api/v1/customers/${props.customerId}/payments`, { amount: Number(pay.amount), method: pay.method, note: pay.note.trim() || null });
    toast.success(t('تم التحصيل')); payOpen.value = false;
    await load(); emit('changed');
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
async function saveAdjust() {
  busy.value = true;
  try {
    await api.post(`/api/v1/customers/${props.customerId}/adjust`, { amount: Number(adj.amount), kind: adj.kind, note: adj.note.trim() });
    toast.success(t('تم تسجيل التسوية')); adjOpen.value = false;
    await load(); emit('changed');
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}

watch(() => props.customerId, load, { immediate: true });
</script>
<style>
.cu-av{width:40px;height:40px;flex:none;border-radius:50%;display:grid;place-items:center;background:var(--brand-soft);color:var(--brand-text);font-family:var(--display);font-weight:700;font-size:18px}
.cu-none{padding:14px 18px}
</style>
