<template>
  <div class="stack lg">
    <PageHeader v-if="!embedded" :title="$t('الواتساب')" :description="$t('رقم واتساب {place} بيبعت الإيصالات والتنبيهات بنفسه. إنت بتكتب نص كل رسالة، والنظام بيبعتها في وقتها ويقولك وصلت ولا لأ.')">
      <template #status>
        <UiBadge v-if="conn" :tone="conn.status === 'connected' ? 'success' : conn.status === 'error' ? 'danger' : 'neutral'" dot>{{ CONN_STATUS[conn.status] || conn.status }}</UiBadge>
        <UiBadge v-if="conn?.sandbox" tone="warning">{{ $t('وضع تجريبي') }}</UiBadge>
      </template>
      <template #actions>
        <UiButton v-if="conn" icon="send" :loading="busy === 'test'" @click="testOpen = true">{{ $t('رسالة تجربة') }}</UiButton>
        <UiButton v-if="conn" variant="outline" icon="refresh" :loading="busy === 'verify'" @click="verify">{{ $t('تأكّد من الاتصال') }}</UiButton>
        <UiButton to="/whatsapp/messages" variant="outline" icon="receipt">{{ $t('سجل الرسايل') }}</UiButton>
      </template>
    </PageHeader>
    <div v-else class="row wa-embed-head">
      <h2 class="grow">{{ $t('ربط الواتساب') }}</h2>
      <UiBadge v-if="conn" :tone="conn.status === 'connected' ? 'success' : conn.status === 'error' ? 'danger' : 'neutral'" dot>{{ CONN_STATUS[conn.status] || conn.status }}</UiBadge>
      <UiBadge v-if="conn?.sandbox" tone="warning">{{ $t('وضع تجريبي') }}</UiBadge>
      <UiButton v-if="conn" icon="send" :loading="busy === 'test'" @click="testOpen = true">{{ $t('رسالة تجربة') }}</UiButton>
      <UiButton v-if="conn" variant="outline" icon="refresh" :loading="busy === 'verify'" @click="verify">{{ $t('تأكّد من الاتصال') }}</UiButton>
      <UiButton to="/whatsapp/messages" variant="outline" icon="receipt">{{ $t('سجل الرسايل') }}</UiButton>
    </div>

    <UiError v-if="error" :text="errText(error)" :request-id="error?.body?.request_id" @retry="load" />
    <UiSkeleton v-else-if="loading" :lines="12" />
    <template v-else>
      <UiAlert v-if="conn?.status === 'error'" tone="danger" :title="$t('الاتصال متوقف')">
        {{ conn.last_error || $t('UPLINKO WA رفض المفتاح.') }}
      </UiAlert>
      <UiAlert v-if="conn?.issues?.length" tone="warning" :title="$t('الرقم متربوط، بس الحساب مش مسموح له يبعت لسه')">
        <ul class="wa-issues">
          <li v-for="i in conn.issues" :key="i.code">{{ i.ar }}</li>
        </ul>
      </UiAlert>

      <!-- not linked yet -->
      <section v-if="!conn" class="panel">
        <div class="panel-head"><h2>{{ $t('اربط رقم الواتساب') }}</h2></div>
        <div class="panel-body stack lg">
          <ol class="wa-steps">
            <li><strong>{{ $t('في UPLINKO WA') }}</strong> {{ $t('اعمل قناة جديدة وامسح الـQR برقم واتساب {place} نفسه.') }}</li>
            <li><strong>{{ $t('في UPLINKO WA') }}</strong> {{ $t('اعمل عميل لحسابك ده، اربطه بالقناة، وطلّع منه مفتاح API.') }}</li>
            <li><strong>{{ $t('هنا') }}</strong> {{ $t('الصق المفتاح. هنتأكد منه فورًا قبل ما نحفظه.') }}</li>
          </ol>
          <div class="form-grid">
            <UiField :label="$t('مفتاح UPLINKO WA')" :hint="$t('بيبدأ بـ sk_live_ أو sk_test_. بيتخزن مشفّر ومش بيتعرض تاني.')" required v-slot="x">
              <UiInput :id="x.id" v-model="form.api_key" mono type="password" placeholder="sk_live_…" autocomplete="off" />
            </UiField>
            <UiField :label="$t('رقم واتساب {place}')" :hint="$t('للعرض على الإيصال وصفحة الاتصال — الإرسال بيتم من القناة المربوطة.')" v-slot="x">
              <UiInput :id="x.id" v-model="form.sender_phone" mono inputmode="tel" placeholder="01012345678" />
            </UiField>
            <UiField :label="$t('عنوان نظام الواتساب (UPLINKO WA)')" :hint="$t('سيبه فاضي ونستخدم {0}', [defaultBase])" v-slot="x">
              <UiInput :id="x.id" v-model="form.base_url" mono :placeholder="defaultBase" />
            </UiField>
          </div>
          <UiButton class="self-start" variant="primary" icon="link" :loading="busy === 'save'" :disabled="form.api_key.trim().length < 12" @click="save">{{ $t('اربط الرقم') }}</UiButton>
        </div>
      </section>

      <!-- linked -->
      <template v-else>
        <div class="grid auto-4">
          <UiStat :label="$t('رقم الواتساب المربوط')" :value="conn.sender_phone || '—'" :hint="[conn.account_name, conn.api_key_hint].filter(Boolean).join(' · ')" />
          <UiStat :label="$t('مستنية الإرسال')" :value="fmtNum(counts.pending)" :tone="counts.pending ? 'warning' : 'neutral'" to="/whatsapp/messages?status=queued" />
          <UiStat :label="$t('اتبعتت آخر ٣٠ يوم')" :value="fmtNum(counts.sent_30d)" tone="success" to="/whatsapp/messages" />
          <UiStat :label="$t('ماوصلتش')" :value="fmtNum(counts.failed_30d)" :tone="counts.failed_30d ? 'danger' : 'neutral'" to="/whatsapp/messages?status=failed" />
        </div>

        <section class="panel">
          <UiTabs v-model="tab" :tabs="tabs" />

          <!-- ---------------- templates ---------------- -->
          <div v-if="tab === 'templates'" class="panel-body flush">
            <p class="p-row caption t-3">{{ $t('أي سطر فيه متغير طلع فاضي بيختفي من الرسالة — عشان كده «الخصم» مش بيظهر في فاتورة من غير خصم.') }}</p>
            <div v-for="group in grouped" :key="group.key">
              <div class="wa-group">{{ group.label }}</div>
              <div v-for="e in group.items" :key="e.key" class="p-row wa-ev">
                <UiSwitch :model-value="e.enabled && e.module_on" :label="''" :disabled="!canTpl || !e.module_on" @update:model-value="(v: boolean) => toggle(e, v)" />
                <span class="grow stack" style="gap:2px;min-width:0">
                  <strong class="sm">{{ L(e) }}<UiBadge v-if="!e.module_on" tone="warning" class="wa-tag">{{ $t('الخاصية مقفولة') }}</UiBadge><UiBadge v-if="e.customised" tone="info" class="wa-tag">{{ $t('معدّل') }}</UiBadge><UiBadge v-if="e.manual && e.audience !== 'owner'" tone="neutral" class="wa-tag">{{ $t('بإيدك') }}</UiBadge></strong>
                  <span class="caption t-3">{{ e.module_on ? L(e, 'desc') : $t('شغّل «{0}» من صفحة الخصائص عشان الرسالة دي تشتغل.', [L(e)]) }}</span>
                </span>
                <UiButton size="sm" variant="outline" icon="edit" @click="edit(e)">{{ canTpl ? $t('تعديل النص') : $t('عرض النص') }}</UiButton>
              </div>
            </div>
          </div>

          <!-- ---------------- settings ---------------- -->
          <div v-else-if="tab === 'settings'" class="panel-body stack lg">
            <UiField :label="$t('أرقام الملاك')" :hint="$t('التقارير والتنبيهات بتروح للأرقام دي. اكتب الرقم واضغط Enter.')" v-slot="x">
              <ChipsInput :id="x.id" v-model="s.owner_phones" mono :max="10" :placeholder="$t('01012345678')" />
            </UiField>

            <div class="form-grid">
              <UiField :label="$t('تقرير آخر اليوم')" v-slot="x">
                <div class="stack sm">
                  <UiSwitch v-model="s.daily_report.enabled" :label="$t('ابعت التقرير كل يوم')" :hint="$t('محتاج رقم مالك واحد على الأقل.')" />
                  <UiInput :id="x.id" v-model="s.daily_report.time" type="time" mono :disabled="!s.daily_report.enabled" />
                </div>
              </UiField>
              <UiField :label="$t('وقت الهدوء')" :hint="$t('الرسايل الهادية بتستنى لحد ما الوقت ده يخلص. إيصال البيع والمرتجع بيروحوا فورًا.')">
                <div class="stack sm">
                  <UiSwitch v-model="s.quiet.enabled" :label="$t('ماتبعتش في الأوقات دي')" />
                  <div class="row">
                    <UiInput v-model="s.quiet.from" type="time" mono :disabled="!s.quiet.enabled" />
                    <span class="caption t-3">{{ $t('إلى') }}</span>
                    <UiInput v-model="s.quiet.to" type="time" mono :disabled="!s.quiet.enabled" />
                  </div>
                </div>
              </UiField>
            </div>

            <div class="stack sm">
              <strong class="sm">{{ $t('تنبيهات صاحب {place}') }}</strong>
              <UiSwitch v-model="s.alerts.low_stock" :label="$t('الأصناف اللي وصلت حد الطلب')" :hint="$t('مرة واحدة في اليوم، في النظام وعلى الواتساب.')" />
              <UiSwitch v-model="s.alerts.expiry" :label="$t('التشغيلات اللي قربت تنتهي')" />
              <UiSwitch v-model="s.alerts.shift_variance" :label="$t('وردية اتقفلت وفيها فرق في الخزنة')" />
            </div>

            <UiButton class="self-start" variant="primary" :loading="busy === 'settings'" @click="saveSettings">{{ $t('حفظ الإعدادات') }}</UiButton>

            <section class="panel wa-danger">
              <div class="panel-head"><h2>{{ $t('فصل الرقم') }}</h2></div>
              <div class="panel-body stack sm">
                <p class="sm t-2">{{ $t('هيتمسح المفتاح ويقف أي إرسال. القوالب والسجل بيفضلوا زي ما هما.') }}</p>
                <div class="row">
                  <UiButton variant="danger" icon="trash" :loading="busy === 'disconnect'" @click="disconnect">{{ $t('افصل الرقم') }}</UiButton>
                  <UiCopy v-if="conn.webhook_url && inbound" :value="conn.webhook_url" block />
                </div>
                <p v-if="!inbound" class="caption t-3">{{ $t('في نسخة الجهاز الإرسال شغال: الإيصالات وطلبك جاهز والتنبيهات والتقرير. الرسايل الجاية من العملاء، زي الطلب بالشات، محتاجة النظام يكون على النت.') }}</p>
                <p v-else class="caption t-3">{{ $t('عنوان الـwebhook ده بيتحط في UPLINKO WA عشان يبلغنا لو رسالة فشلت بعد ما اتبعتت.') }}<template v-if="hasModule('chat_ordering')"> {{ $t('وعشان «الطلب بالشات» يشتغل، سيب الأحداث كلها أو علّم على message.received.') }}</template></p>
              </div>
            </section>
          </div>

          <!-- ---------------- daily report ---------------- -->
          <div v-else class="panel-body stack lg">
            <template v-if="report">
              <div class="grid auto-4">
                <UiStat :label="$t('مبيعات النهاردة')" :value="fmtMoney(report.figures.sales, currency)" :hint="$t('{0} فاتورة', [report.figures.invoices])" tone="primary" />
                <UiStat :label="$t('الربح')" :value="fmtMoney(report.figures.profit, currency)" />
                <UiStat :label="$t('الكاش في الخزنة')" :value="fmtMoney(report.figures.cash, currency)" />
                <UiStat :label="$t('فرق الخزنة')" :value="isExact(report.figures.cash_diff) ? $t('مظبوط') : fmtSigned(report.figures.cash_diff)" :tone="isExact(report.figures.cash_diff) ? 'neutral' : 'warning'" />
              </div>
              <div class="stack sm">
                <strong class="sm">{{ $t('الرسالة زي ما هتوصل') }}</strong>
                <pre class="wa-preview">{{ report.text }}</pre>
              </div>
              <div class="row">
                <UiButton variant="primary" icon="send" :loading="busy === 'report'" :disabled="!report.to.length" @click="sendReport">{{ $t('ابعت التقرير دلوقتي') }}</UiButton>
                <span v-if="!report.to.length" class="caption t-bad">{{ $t('ضيف رقم مالك من الإعدادات الأول.') }}</span>
                <span v-else class="caption t-3 mono ltr">{{ report.to.join('، ') }}</span>
              </div>
            </template>
            <UiEmpty v-else icon="chart" :title="$t('التقرير مش متاح')" :text="$t('فعّل خاصية «تقرير آخر اليوم للمالك» من صفحة الخصائص.')" />
          </div>
        </section>
      </template>
    </template>

    <!-- editing one template -->
    <UiDrawer :open="!!editing" :title="editing ? L(editing) : ''" :subtitle="editing ? L(editing, 'desc') : ''" width="720px" @close="editing = null">
      <div v-if="editing" class="stack lg">
        <UiAlert v-if="!editing.ready" tone="info">{{ $t('الحدث ده هيشتغل لوحده في M{0}. دلوقتي تقدر تبعته بإيدك من الشاشة بتاعته.', [editing.ready ? 5 : editing.since]) }}</UiAlert>
        <div class="stack sm">
          <strong class="sm">{{ $t('المتغيرات — دوس عشان تضيفه') }}</strong>
          <div class="wa-vars">
            <button v-for="v in editing.vars" :key="v.key" type="button" class="chip" :title="`{{${v.key}}}`" @click="insertVar(v.key)">{{ L(v) }}</button>
          </div>
        </div>
        <UiField :label="$t('نص الرسالة')" :hint="$t('*النص بين نجمتين* بيطلع عريض في الواتساب.')" v-slot="x">
          <UiTextarea :id="x.id" ref="bodyEl" v-model="draft" :rows="12" :disabled="!canTpl" />
        </UiField>
        <div class="stack sm">
          <strong class="sm">{{ $t('المعاينة') }}</strong>
          <pre class="wa-preview">{{ previewText }}</pre>
        </div>
      </div>
      <template v-if="editing && canTpl" #footer>
        <UiButton variant="primary" :loading="busy === 'tpl'" :disabled="!draft.trim()" @click="saveTemplate">{{ $t('حفظ') }}</UiButton>
        <UiButton variant="ghost" :loading="busy === 'reset'" @click="resetTemplate">{{ $t('رجّع النص الأصلي') }}</UiButton>
      </template>
    </UiDrawer>

    <UiModal :open="testOpen" :title="$t('رسالة تجربة')" size="sm" @close="testOpen = false">
      <UiField :label="$t('ابعت لأي رقم')" :hint="$t('هتتبعت من رقم الواتساب المربوط.')" v-slot="x">
        <UiInput :id="x.id" v-model="testPhone" mono inputmode="tel" placeholder="01012345678" />
      </UiField>
      <template #footer>
        <UiButton variant="primary" :loading="busy === 'test'" :disabled="testPhone.trim().length < 8" @click="sendTest">{{ $t('ابعت') }}</UiButton>
        <UiButton variant="ghost" @click="testOpen = false">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import ChipsInput from '../components/ChipsInput.vue';
import { UiAlert, UiBadge, UiButton, UiCopy, UiDrawer, UiEmpty, UiError, UiField, UiInput, UiModal, UiSkeleton, UiStat, UiSwitch, UiTabs, UiTextarea, confirm, fmtMoney, fmtNum, fmtSigned, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, hasModule, me } from '../session';
import { L, t } from '../../i18n';

const CONN_STATUS: Record<string, string> = { connected: t('متصل'), error: t('فيه مشكلة'), unverified: t('لسه ماتأكدناش'), disabled: t('موقوف') };

/** `embedded`: shown as the WhatsApp section of Settings (Administration), under the settings' own title. */
defineProps<{ embedded?: boolean }>();
const loading = ref(true); const error = ref<any>(null); const busy = ref<string>('');
const defaultBase = ref(''); const inbound = ref(true);
const conn = ref<any>(null);
const counts = ref<any>({ pending: 0, sent_30d: 0, failed_30d: 0 });
const events = ref<any[]>([]);
const s = ref<any>({ owner_phones: [], quiet: { enabled: false, from: '22:00', to: '09:00' }, daily_report: { enabled: false, time: '21:00' }, alerts: { low_stock: true, expiry: true, shift_variance: true } });
const tab = ref('templates');
const form = ref({ api_key: '', sender_phone: '', base_url: '' });
const editing = ref<any>(null); const draft = ref(''); const previewText = ref(''); const bodyEl = ref<any>(null);
const testOpen = ref(false); const testPhone = ref('');
const report = ref<any>(null);

const currency = computed(() => me.value?.tenant.currency || 'EGP');
const canTpl = computed(() => can('template.manage'));
const isExact = (v: any) => Math.abs(Number(v || 0)) < 0.005;
const tabs = computed(() => [
  { key: 'templates', label: t('القوالب'), count: events.value.filter((e) => e.enabled).length },
  { key: 'settings', label: t('الإعدادات') },
  ...(hasModule('owner_daily_report') ? [{ key: 'report', label: t('تقرير آخر اليوم') }] : []),
]);
const grouped = computed(() => [
  { key: 'customer', label: t('رسايل العميل'), items: events.value.filter((e) => e.audience === 'customer') },
  { key: 'owner', label: t('رسايل صاحب {place}'), items: events.value.filter((e) => e.audience === 'owner') },
  { key: 'supplier', label: t('رسايل المورد'), items: events.value.filter((e) => e.audience === 'supplier') },
].filter((g) => g.items.length));

async function load() {
  error.value = null;
  try {
    const r = await api.get('/api/v1/whatsapp');
    conn.value = r.connection; counts.value = r.counts; events.value = r.events; s.value = r.settings;
    defaultBase.value = r.default_base_url || ''; inbound.value = r.inbound !== false;
  } catch (e) { error.value = e; } finally { loading.value = false; }
}
async function loadReport() {
  if (!hasModule('owner_daily_report')) { report.value = null; return; }
  try { report.value = await api.get('/api/v1/whatsapp/report'); } catch { report.value = null; }
}

async function save() {
  busy.value = 'save';
  try {
    await api.put('/api/v1/whatsapp/connection', { api_key: form.value.api_key.trim(), sender_phone: form.value.sender_phone.trim() || null, base_url: form.value.base_url.trim() || undefined });
    form.value = { api_key: '', sender_phone: '', base_url: '' };
    toast.success(t('الرقم اتربط'));
    await load();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function verify() {
  busy.value = 'verify';
  try {
    const r = await api.post('/api/v1/whatsapp/verify');
    conn.value = r.connection;
    if (r.ok) toast.success(t('الاتصال شغال')); else toast.error(r.error || t('الاتصال مش شغال'));
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function disconnect() {
  if (!(await confirm({ title: t('فصل رقم الواتساب'), message: t('هيتمسح المفتاح ويقف أي إرسال، والرسايل المستنية هتتلغي. القوالب والسجل بيفضلوا.'), confirmLabel: t('افصل الرقم'), danger: true }))) return;
  busy.value = 'disconnect';
  try { await api.del('/api/v1/whatsapp/connection'); toast.success(t('الرقم اتفصل')); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function saveSettings() {
  busy.value = 'settings';
  try { const r = await api.put('/api/v1/whatsapp/settings', s.value); s.value = r.settings; toast.success(t('اتحفظت')); await loadReport(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function toggle(e: any, on: boolean) {
  const was = e.enabled; e.enabled = on;
  try { await api.put(`/api/v1/whatsapp/templates/${e.key}`, { body: e.body, enabled: on }); }
  catch (err) { e.enabled = was; toast.error(errText(err)); }
}
function edit(e: any) { editing.value = e; draft.value = e.body; previewText.value = ''; refreshPreview(); }
async function refreshPreview() {
  if (!editing.value) return;
  try { const r = await api.post('/api/v1/whatsapp/preview', { event: editing.value.key, body: draft.value }); previewText.value = r.text; }
  catch (e) { previewText.value = errText(e); }
}
function insertVar(key: string) {
  const el = bodyEl.value?.$el as HTMLTextAreaElement | undefined;
  const token = `{{${key}}}`;
  if (!el) { draft.value += token; return; }
  const a = el.selectionStart ?? draft.value.length; const b = el.selectionEnd ?? a;
  draft.value = draft.value.slice(0, a) + token + draft.value.slice(b);
  nextTick(() => { el.focus(); el.setSelectionRange(a + token.length, a + token.length); });
}
async function saveTemplate() {
  busy.value = 'tpl';
  try {
    const r = await api.put(`/api/v1/whatsapp/templates/${editing.value.key}`, { body: draft.value, enabled: editing.value.enabled });
    Object.assign(editing.value, { body: r.body, customised: r.body.trim() !== editing.value.default_body.trim() });
    toast.success(t('اتحفظ'));
    editing.value = null;
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function resetTemplate() {
  busy.value = 'reset';
  try {
    const r = await api.post(`/api/v1/whatsapp/templates/${editing.value.key}/reset`);
    draft.value = r.body; Object.assign(editing.value, { body: r.body, customised: false });
    toast.success(t('رجع للنص الأصلي'));
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function sendTest() {
  busy.value = 'test';
  try { await api.post('/api/v1/whatsapp/test', { phone: testPhone.value.trim() }); testOpen.value = false; toast.success(t('الرسالة في الطابور — هتوصل خلال ثواني')); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function sendReport() {
  busy.value = 'report';
  try { const r = await api.post('/api/v1/whatsapp/report/send', {}); toast.success(t('التقرير اتبعت لـ{0} رقم', [r.queued])); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
let previewTimer: any = null;
watch(draft, () => { clearTimeout(previewTimer); previewTimer = setTimeout(refreshPreview, 300); });
watch(tab, (v) => { if (v === 'report' && !report.value) loadReport(); });
onMounted(load);
</script>
<style>
.wa-embed-head{align-items:center;flex-wrap:wrap;gap:8px}
.wa-embed-head h2{font-size:var(--fs-h3, 18px);margin:0}
.wa-steps{display:flex;flex-direction:column;gap:8px;margin:0;padding-inline-start:20px;font-size:var(--fs-sm);line-height:var(--lh-sm);color:var(--ink-2)}
.wa-steps li::marker{color:var(--brand-text);font-weight:700}
.wa-steps strong{color:var(--ink);margin-inline-end:4px}
.wa-group{padding:10px 16px;background:var(--tile-2);border-bottom:1px solid var(--line);font-size:var(--fs-caption);color:var(--ink-3)}
.wa-ev{gap:14px;align-items:center}
.wa-tag{margin-inline-start:8px}
.wa-vars{display:flex;flex-wrap:wrap;gap:6px}
.wa-danger{border-color:var(--bad);margin-top:8px}
.wa-issues{margin:0;padding-inline-start:18px;display:flex;flex-direction:column;gap:4px}
</style>
