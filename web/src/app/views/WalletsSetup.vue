<template>
  <div class="stack lg">
    <PageHeader :title="$t('إعداد المحافظ')" :description="$t('محافظك وعمولة كل عملية، والموبايل اللي بيسمّع رسايل المحافظ على البرنامج.')" :crumbs="[{ label: $t('المحافظ والشحن'), to: '/' }]" />

    <section class="panel">
      <div class="panel-head"><h2>{{ $t('المحافظ') }}</h2><UiButton size="sm" variant="primary" icon="plus" @click="openWallet(null)">{{ $t('ضيف محفظة') }}</UiButton></div>
      <div class="panel-body flush">
        <p v-if="d && !d.wallets.length" class="nf-none">{{ $t('ضيف كل خط محفظة، وحساب انستا باي، ومكنة فوري لو عندك.') }}</p>
        <div v-for="w in d?.wallets || []" :key="w.id" class="ws-wallet" :style="{ '--tint': kindOf(w.kind).tint }">
          <div class="tr-row">
            <span class="ws-dot" aria-hidden="true"></span>
            <span class="tr-main"><strong class="sm">{{ w.name }}</strong><span class="caption t-3">{{ kindOf(w.kind).label }}<template v-if="w.number">، <span dir="ltr">{{ w.number }}</span></template></span></span>
            <span class="tr-num">{{ fmtMoney(w.balance, cur) }}</span>
            <UiButton size="sm" variant="ghost" icon="edit" @click="openWallet(w)">{{ $t('عدّل') }}</UiButton>
          </div>
          <div class="ws-fees">
            <table class="tr-table">
              <thead><tr><th>{{ $t('العملية') }}</th><th>{{ $t('نسبة %') }}</th><th>{{ $t('ثابت') }}</th><th>{{ $t('أقل عمولة') }}</th><th>{{ $t('أقصى عمولة') }}</th><th>{{ $t('عمولة الشركة %') }}</th></tr></thead>
              <tbody>
                <tr v-for="r in feeRows(w)" :key="r.op">
                  <td>{{ OP_LABEL()[r.op] }}</td>
                  <td><UiInput v-model="r.pct" class="ws-n" inputmode="decimal" :aria-label="$t('نسبة {0}', [OP_LABEL()[r.op]])" /></td>
                  <td><UiInput v-model="r.fixed" class="ws-n" inputmode="decimal" :aria-label="$t('ثابت {0}', [OP_LABEL()[r.op]])" /></td>
                  <td><UiInput v-model="r.min_fee" class="ws-n" inputmode="decimal" :aria-label="$t('أقل عمولة {0}', [OP_LABEL()[r.op]])" /></td>
                  <td><UiInput v-model="r.max_fee" class="ws-n" inputmode="decimal" :placeholder="$t('مفيش')" :aria-label="$t('أقصى عمولة {0}', [OP_LABEL()[r.op]])" /></td>
                  <td><UiInput v-model="r.provider_pct" class="ws-n" inputmode="decimal" :aria-label="$t('عمولة الشركة {0}', [OP_LABEL()[r.op]])" /></td>
                </tr>
              </tbody>
            </table>
            <div class="row" style="justify-content:space-between;gap:8px;flex-wrap:wrap;padding:8px 18px 14px">
              <span class="caption t-3">{{ $t('مثال: تحويل 1000 = {0} عمولة', [fmtNum(example(w), 2)]) }}</span>
              <UiButton size="sm" variant="outline" icon="check" :loading="busy === w.id" @click="saveFees(w)">{{ $t('احفظ الأسعار') }}</UiButton>
            </div>
          </div>
        </div>
      </div>
    </section>

    <section class="panel">
      <div class="panel-head"><h2>{{ $t('موبايل المحافظ') }}</h2><UiButton size="sm" variant="primary" icon="plus" :disabled="!d?.wallets.length" @click="openDevice">{{ $t('وصّل موبايل') }}</UiButton></div>
      <div class="panel-body stack">
        <p class="sm t-2" style="margin:0">{{ $t('الموبايل اللي فيه شرايح المحافظ بيبعت كل رسالة تحويل للبرنامج أول ما توصله. البرنامج بيقرا منها المبلغ والرقم والرصيد ورقم العملية، ويسجّلها بعمولتها لوحده. رسايل انستا باي من البنك بتتسمع بنفس الطريقة.') }}</p>
        <div v-for="x in d?.devices || []" :key="x.id" class="tr-row" style="padding-inline:0">
          <UiIcon name="phone" :size="18" />
          <span class="tr-main"><strong class="sm">{{ x.name }}</strong><span class="caption t-3">{{ x.wallet_ids.map(nameOf).join('، ') || $t('من غير محافظ') }}، {{ x.auto ? $t('بيسجّل لوحده') : $t('بيستنى تأكيد') }}، {{ x.last_seen_at ? $t('آخر رسالة {0}', [fmtRel(x.last_seen_at)]) : $t('لسه مبعتش') }}</span></span>
          <UiButton size="sm" variant="ghost" @click="tryFor = x">{{ $t('جرّب رسالة') }}</UiButton>
          <UiButton size="sm" variant="ghost" icon="trash" :aria-label="$t('افصل {0}', [x.name])" @click="revoke(x)">{{ $t('افصل') }}</UiButton>
        </div>
      </div>
    </section>

    <!-- a wallet -->
    <UiModal :open="walletOpen" :title="wf.id ? $t('تعديل المحفظة') : $t('محفظة جديدة')" size="sm" @close="walletOpen = false">
      <form class="stack" @submit.prevent="saveWallet">
        <UiField :label="$t('النوع')"><UiSelect v-model="wf.kind" :options="KINDS().map((k) => ({ value: k.value, label: k.label }))" /></UiField>
        <UiField :label="$t('الاسم')" required><UiInput v-model="wf.name" :placeholder="$t('فودافون كاش 1')" /></UiField>
        <UiField :label="wf.kind === 'instapay' ? $t('عنوان الدفع (IPA)') : isMachine(wf.kind) ? $t('رقم المكنة') : $t('رقم الخط')"><UiInput v-model="wf.number" dir="ltr" /></UiField>
        <UiField v-if="!wf.id" :label="$t('الرصيد اللي فيها دلوقتي')"><UiInput v-model="wf.opening_balance" inputmode="decimal" /></UiField>
        <div class="tr-grid2">
          <UiField :label="$t('حد التحويل في اليوم')" :hint="$t('اختياري')"><UiInput v-model="wf.daily_limit" inputmode="decimal" /></UiField>
          <UiField :label="$t('حد الشهر')" :hint="$t('اختياري')"><UiInput v-model="wf.monthly_limit" inputmode="decimal" /></UiField>
        </div>
        <UiSwitch v-if="wf.id" v-model="wf.archived" :label="$t('اقفل المحفظة دي')" />
        <div class="row" style="justify-content:flex-end;gap:8px"><UiButton variant="ghost" @click="walletOpen = false">{{ $t('إلغاء') }}</UiButton><UiButton type="submit" variant="primary" icon="check" :loading="!!busy" :disabled="wf.name.trim().length < 2">{{ $t('احفظ') }}</UiButton></div>
      </form>
    </UiModal>

    <!-- a phone: minted, then its link shown once with the steps -->
    <UiModal :open="deviceOpen" :title="made ? $t('وصّل «{0}»', [made.device.name]) : $t('موبايل المحافظ')" size="md" @close="closeDevice">
      <form v-if="!made" class="stack" @submit.prevent="saveDevice">
        <UiField :label="$t('اسم الموبايل')" required><UiInput v-model="df.name" :placeholder="$t('موبايل المحافظ')" /></UiField>
        <div class="stack" style="gap:6px"><span class="sm t-2">{{ $t('المحافظ اللي شرايحها فيه') }}</span>
          <label v-for="w in d?.wallets || []" :key="w.id" class="perm" :class="{ on: df.wallet_ids.includes(w.id) }"><input v-model="df.wallet_ids" type="checkbox" :value="w.id" /><span>{{ w.name }}</span></label></div>
        <UiField v-if="registers.length > 1" :label="$t('فلوسها بتتحسب في درج')"><UiSelect v-model="df.register_id" :options="registers.map((r: any) => ({ value: r.id, label: r.name }))" /></UiField>
        <UiSwitch v-model="df.auto" :label="$t('سجّل العملية لوحده لما الرسالة تكون واضحة')" :hint="$t('لو قفلتها، الرسايل بتستنى في «رسايل محتاجة نظرة» لحد ما حد يأكدها.')" />
        <div class="row" style="justify-content:flex-end;gap:8px"><UiButton variant="ghost" @click="closeDevice">{{ $t('إلغاء') }}</UiButton><UiButton type="submit" variant="primary" icon="check" :loading="!!busy" :disabled="df.name.trim().length < 2 || !df.wallet_ids.length">{{ $t('اعمل الرابط') }}</UiButton></div>
      </form>
      <div v-else class="stack">
        <UiAlert tone="warning">{{ $t('الرابط ده بيظهر مرة واحدة. انسخه دلوقتي. لو ضاع، افصل الموبايل ووصّله تاني.') }}</UiAlert>
        <div class="ws-link">
          <img :src="`/api/v1/qr?text=${encodeURIComponent(hookUrl)}`" :alt="$t('كود الرابط')" width="148" height="148" />
          <div class="stack" style="gap:8px;min-width:0">
            <span class="sm t-2">{{ $t('الرابط') }}</span>
            <code class="ws-code" dir="ltr">{{ hookUrl }}</code>
            <UiButton size="sm" variant="outline" icon="copy" @click="copy(hookUrl)">{{ $t('انسخ الرابط') }}</UiButton>
          </div>
        </div>
        <ol class="ws-steps">
          <li>{{ $t('على الموبايل اللي فيه شرايح المحافظ، نزّل تطبيق «Incoming SMS to URL forwarder» من F-Droid (مجاني ومفتوح المصدر).') }}</li>
          <li>{{ $t('اضغط + واعمل قاعدة: المرسل «*»، والرابط اللي فوق (أو امسح الكود بكاميرا الموبايل).') }}</li>
          <li>{{ $t('في «JSON payload template» الصق القالب ده:') }} <code class="ws-code" dir="ltr">{{ FORWARD_TEMPLATE }}</code> <UiButton size="sm" variant="ghost" icon="copy" @click="copy(FORWARD_TEMPLATE)">{{ $t('انسخ') }}</UiButton></li>
          <li>{{ $t('اسمح للتطبيق بالرسايل، وشيله من «توفير البطارية» عشان يفضل شغال.') }}</li>
          <li>{{ $t('اضغط «Test». لما يرد «ok» يبقى اتوصل، وأي تحويل جاي هيظهر في «بيحصل دلوقتي».') }}</li>
        </ol>
        <p v-if="desk" class="caption t-2">{{ $t('برنامج الويندوز: الموبايل لازم يكون على نفس الواي فاي بتاع الكمبيوتر، والرابط فيه عنوان الكمبيوتر على الشبكة.') }}</p>
        <div class="row" style="justify-content:flex-end"><UiButton variant="primary" @click="closeDevice">{{ $t('تمام') }}</UiButton></div>
      </div>
    </UiModal>

    <!-- try a message -->
    <UiModal :open="!!tryFor" :title="$t('جرّب رسالة على «{0}»', [tryFor?.name || ''])" size="md" @close="tryFor = null; tried = null">
      <div class="stack">
        <p class="sm t-2" style="margin:0">{{ $t('الصق رسالة من رسايل المحفظة زي ما هي. هتعدّي على نفس الطريق اللي الرسالة الحقيقية بتعدّي عليه، وتتسجل لو كانت واضحة.') }}</p>
        <UiField :label="$t('المرسل')"><UiInput v-model="tf.sender" dir="ltr" placeholder="VF-Cash" /></UiField>
        <UiField :label="$t('الرسالة')"><UiTextarea v-model="tf.text" :rows="4" dir="auto" :placeholder="$t('تم استلام مبلغ 500 جنيه من رقم 01012345678 رصيدك الحالي 3250 جنيه')" /></UiField>
        <UiButton variant="primary" :loading="!!busy" :disabled="tf.text.trim().length < 5" @click="runTry">{{ $t('جرّب') }}</UiButton>
        <div v-if="tried" class="tr-sum">
          <template v-if="tried.duplicate"><span>{{ $t('الرسالة دي وصلت قبل كده') }}</span></template>
          <template v-else>
            <span>{{ $t('الاتجاه') }} <b>{{ tried.parsed?.dir === 'in' ? $t('داخل المحفظة') : tried.parsed?.dir === 'out' ? $t('خارج من المحفظة') : $t('مش واضح') }}</b></span>
            <span>{{ $t('المبلغ') }} <b>{{ tried.parsed?.amount ?? '—' }}</b></span>
            <span>{{ $t('الرصيد') }} <b>{{ tried.parsed?.balance ?? '—' }}</b></span>
            <span>{{ $t('الرقم') }} <b dir="ltr">{{ tried.parsed?.counterparty || '—' }}</b></span>
            <span>{{ tried.op ? $t('اتسجلت {0}', [tried.op.code]) : $t('متسجلتش: هتستنى في «رسايل محتاجة نظرة»') }}</span>
          </template>
        </div>
      </div>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiAlert, UiButton, UiField, UiIcon, UiInput, UiModal, UiSelect, UiSwitch, UiTextarea, confirm, fmtMoney, fmtNum, fmtRel, toast } from '../../ui';
import { api, errText } from '../../api';
import { me } from '../session';
import { t } from '../../i18n';
import { toNum } from '../contractors';
import { FORWARD_TEMPLATE, KINDS, OP_LABEL, isMachine, kindOf } from '../wallets';
import '../nursery.css';
import '../trades.css';

/** Wallets and their prices; the phone that forwards their messages, its link shown once with the steps; a message tried by hand. */
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const desk = computed(() => (me.value as any)?.edition === 'desktop' || /^(127\.|localhost)/.test(location.hostname));
const d = ref<any>(null); const busy = ref<string | boolean>(false); const registers = ref<any[]>([]); const lanBase = ref<string>('');
const fees = ref<Record<string, any[]>>({});
async function load() {
  try {
    d.value = await api.get('/api/v1/wallets/desk');
    const m: Record<string, any[]> = {};
    for (const w of d.value.wallets) {
      const ops = isMachine(w.kind) ? ['topup', 'bill'] : w.kind === 'instapay' || w.kind === 'bank' ? ['send'] : ['send', 'cash_out', 'topup'];
      m[w.id] = ops.map((op) => { const f = (w.fees || []).find((x: any) => x.op === op); return { op, pct: String(f?.pct ?? 0), fixed: String(f?.fixed ?? 0), min_fee: String(f?.min_fee ?? 0), max_fee: f?.max_fee == null ? '' : String(f.max_fee), provider_pct: String(f?.provider_pct ?? 0) }; });
    }
    fees.value = m;
  } catch (e) { toast.error(errText(e)); }
}
const feeRows = (w: any) => fees.value[w.id] || [];
const nameOf = (id: string) => d.value?.wallets.find((w: any) => w.id === id)?.name || '';
function example(w: any): number { const r = feeRows(w)[0]; if (!r) return 0; let f = (1000 * toNum(r.pct)) / 100 + toNum(r.fixed); f = Math.max(f, toNum(r.min_fee)); if (r.max_fee !== '') f = Math.min(f, toNum(r.max_fee)); return Math.ceil(f); }
async function saveFees(w: any) {
  busy.value = w.id;
  try { await api.put(`/api/v1/wallets/${w.id}/fees`, { fees: feeRows(w).map((r) => ({ op: r.op, pct: toNum(r.pct), fixed: toNum(r.fixed), min_fee: toNum(r.min_fee), max_fee: r.max_fee === '' ? null : toNum(r.max_fee), provider_pct: toNum(r.provider_pct) })) }); toast.success(t('أسعار «{0}» اتحفظت', [w.name])); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}

const walletOpen = ref(false); const wf = reactive<any>({ id: null, kind: 'vodafone_cash', name: '', number: '', opening_balance: '', daily_limit: '', monthly_limit: '', archived: false });
function openWallet(w: any) { Object.assign(wf, w ? { id: w.id, kind: w.kind, name: w.name, number: w.number || '', opening_balance: '', daily_limit: w.daily_limit ?? '', monthly_limit: w.monthly_limit ?? '', archived: false } : { id: null, kind: 'vodafone_cash', name: '', number: '', opening_balance: '', daily_limit: '', monthly_limit: '', archived: false }); walletOpen.value = true; }
async function saveWallet() {
  busy.value = true;
  const body = { kind: wf.kind, name: wf.name.trim(), number: wf.number.trim() || null, daily_limit: toNum(wf.daily_limit) || null, monthly_limit: toNum(wf.monthly_limit) || null };
  try {
    if (wf.id) await api.put(`/api/v1/wallets/${wf.id}`, { ...body, status: wf.archived ? 'archived' : 'active' });
    else await api.post('/api/v1/wallets', { ...body, opening_balance: toNum(wf.opening_balance) });
    walletOpen.value = false; toast.success(t('المحفظة اتحفظت')); await load();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}

const deviceOpen = ref(false); const made = ref<any>(null); const df = reactive<any>({ name: '', wallet_ids: [] as string[], register_id: '', auto: true });
function openDevice() { Object.assign(df, { name: t('موبايل المحافظ'), wallet_ids: (d.value?.wallets || []).filter((w: any) => !isMachine(w.kind)).map((w: any) => w.id), register_id: registers.value[0]?.id || '', auto: true }); made.value = null; deviceOpen.value = true; }
async function saveDevice() {
  busy.value = true;
  try { made.value = await api.post('/api/v1/wallets/devices', { name: df.name.trim(), wallet_ids: df.wallet_ids, register_id: df.register_id || null, auto: df.auto }); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
function closeDevice() { deviceOpen.value = false; made.value = null; }
const hookUrl = computed(() => (made.value ? `${lanBase.value || location.origin}/api/wallet-hook/v1/${made.value.token}` : ''));
async function revoke(x: any) {
  if (!(await confirm({ title: t('تفصل «{0}»؟', [x.name]), message: t('رسايله مش هتتسمع تاني لحد ما توصّله من جديد.'), confirmLabel: t('افصل'), danger: true }))) return;
  try { await api.post(`/api/v1/wallets/devices/${x.id}/revoke`); await load(); } catch (e) { toast.error(errText(e)); }
}
async function copy(s: string) { try { await navigator.clipboard.writeText(s); toast.success(t('اتنسخ')); } catch { toast.error(t('انسخه بإيدك')); } }

const tryFor = ref<any>(null); const tf = reactive({ sender: 'VF-Cash', text: '' }); const tried = ref<any>(null);
async function runTry() {
  busy.value = true;
  try { tried.value = await api.post(`/api/v1/wallets/devices/${tryFor.value.id}/try`, { sender: tf.sender, text: tf.text }); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
onMounted(async () => {
  await load();
  try { registers.value = (await api.get('/api/v1/pos/boot')).registers || []; } catch { registers.value = []; }
  try { const n = await api.get('/api/v1/network'); if (n?.lan_url) lanBase.value = n.lan_url; } catch { /* the web edition has no shop network to offer */ }
});
</script>
<style>
.ws-wallet{border-top:1px solid var(--line)}
.ws-wallet:first-child{border-top:0}
.ws-dot{width:12px;height:12px;border-radius:3px;background:var(--tint);flex:none}
.ws-fees .tr-table td{padding:6px 10px}
.ws-fees{overflow-x:auto;padding:0 8px}
.ws-n{max-width:96px}
.ws-n input{text-align:end;font-variant-numeric:tabular-nums}
.ws-link{display:flex;gap:16px;align-items:center;flex-wrap:wrap;padding:12px;border:1px solid var(--line);border-radius:var(--r-2);background:var(--tile-2)}
.ws-link img{background:#fff;border-radius:6px;padding:6px;flex:none}
.ws-code{display:block;font-family:var(--mono, monospace);font-size:12px;word-break:break-all;background:var(--tile);border:1px solid var(--line);border-radius:6px;padding:6px 8px;margin:4px 0}
.ws-steps{margin:0;padding-inline-start:20px;display:flex;flex-direction:column;gap:8px;font-size:var(--fs-sm);line-height:1.7}
</style>
