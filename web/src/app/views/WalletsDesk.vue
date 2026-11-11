<template>
  <div class="stack lg">
    <PageHeader :title="$t('المحافظ والشحن')" :description="d ? dayText(d.day, true) : ''">
      <template #actions>
        <UiButton v-if="can('wallet.close')" variant="outline" icon="check" to="/wallets/close">{{ $t('تقفيل اليوم') }}</UiButton>
        <UiButton v-if="can('wallet.manage')" variant="ghost" icon="settings" to="/wallets/setup">{{ $t('الإعداد') }}</UiButton>
      </template>
    </PageHeader>

    <UiSkeleton v-if="!d" :lines="6" />
    <UiEmpty v-else-if="!d.wallets.length" icon="wallet" :title="$t('ضيف محافظك الأول')" :text="$t('كل خط فودافون كاش أو اتصالات أو أورنج أو وي، وحساب انستا باي، ومكنة فوري: محفظة برصيدها وعمولتها.')">
      <UiButton v-if="can('wallet.manage')" variant="primary" icon="plus" to="/wallets/setup">{{ $t('ضيف محفظة') }}</UiButton>
    </UiEmpty>
    <template v-else>
      <!-- the lines on the counter: each with what the records say and what its own last message said -->
      <div class="wd-lines" role="radiogroup" :aria-label="$t('المحفظة')">
        <button v-for="w in d.wallets" :key="w.id" type="button" class="wd-line" :class="{ on: f.wallet_id === w.id }" role="radio" :aria-checked="f.wallet_id === w.id" :style="{ '--tint': kindOf(w.kind).tint }" @click="pickWallet(w)">
          <span class="wd-chip" aria-hidden="true"></span>
          <span class="wd-line-top"><strong>{{ w.name }}</strong><span v-if="listening(w)" class="wd-live" :title="$t('بيسمع رسايلها')">{{ $t('بيسمع') }}</span></span>
          <span class="wd-bal num">{{ fmtMoney(w.balance, cur) }}</span>
          <span v-if="w.reported_balance !== null && Math.abs(w.reported_balance - w.balance) >= 0.01" class="caption t-warn">{{ $t('آخر رسالة: {0}', [fmtMoney(w.reported_balance, cur)]) }}</span>
          <span v-else class="caption t-3">{{ w.number || kindOf(w.kind).label }}</span>
          <span v-if="w.daily_limit" class="wd-limit" :aria-label="$t('من حد اليوم')"><span :style="{ width: Math.min(100, (w.out_today / w.daily_limit) * 100) + '%' }"></span></span>
        </button>
      </div>

      <dl class="vh-sum">
        <div><dt>{{ $t('عمليات النهارده') }}</dt><dd>{{ d.totals.count }}<span v-if="d.totals.from_messages" class="bh-dd2">{{ $t('{0} اتسجلت من الرسايل', [d.totals.from_messages]) }}</span></dd></div>
        <div><dt>{{ $t('حجم التحويلات') }}</dt><dd>{{ fmtMoney(d.totals.volume, cur) }}</dd></div>
        <div><dt>{{ $t('العمولة') }}</dt><dd class="t-ok">{{ fmtMoney(d.totals.profit, cur) }}<span v-if="d.totals.commission" class="bh-dd2">{{ $t('منها {0} من الشركات', [fmtMoney(d.totals.commission, cur)]) }}</span></dd></div>
        <div><dt>{{ $t('الدرج') }}</dt><dd><span class="t-ok">+{{ fmtNum(d.totals.cash_in, 2) }}</span> <span class="t-bad">−{{ fmtNum(d.totals.cash_out, 2) }}</span></dd></div>
      </dl>

      <div class="wd-grid">
        <!-- the counter: which wallet, what, how much, and what changes hands -->
        <section class="panel wd-entry">
          <div class="panel-head"><h2>{{ wallet ? wallet.name : $t('عملية جديدة') }}</h2><span v-if="f.inbox_id" class="tr-chip">{{ $t('من رسالة') }}</span></div>
          <form class="panel-body stack" @submit.prevent="save">
            <div class="wd-ops" role="radiogroup" :aria-label="$t('العملية')">
              <button v-for="o in ops" :key="o" type="button" class="bk-chip" :class="{ on: f.op === o }" role="radio" :aria-checked="f.op === o" @click="f.op = o; feeAuto = true; quote()">{{ OP_LABEL()[o] }}</button>
            </div>
            <label class="wd-amount">
              <span class="sm t-2">{{ $t('المبلغ') }}</span>
              <input ref="amountBox" v-model="f.amount" class="wd-amount-in num" inputmode="decimal" autocomplete="off" :aria-label="$t('المبلغ')" placeholder="0" @input="quote" />
            </label>
            <div class="wd-quick"><button v-for="n in [50, 100, 200, 500, 1000, 2000]" :key="n" type="button" class="bk-chip" @click="f.amount = String(n); quote()">{{ fmtNum(n) }}</button></div>
            <div class="tr-grid2">
              <UiField v-if="hasFee" :label="$t('العمولة')" :hint="feeAuto ? $t('من أسعارك') : $t('اتغيّرت بإيدك')"><UiInput v-model="f.fee" inputmode="decimal" @update:model-value="feeAuto = false" /></UiField>
              <UiField :label="f.op === 'cash_out' || f.op === 'receive' ? $t('رقم اللي حوّل') : $t('رقم العميل')"><UiInput v-model="f.counterparty" inputmode="tel" dir="ltr" /></UiField>
            </div>
            <div class="wd-hand" :class="hand.tone"><span>{{ hand.label }}</span><b class="num">{{ hand.tone === 'none' ? '' : fmtMoney(hand.value, cur) }}</b></div>
            <UiField v-if="registers.length > 1" :label="$t('الدرج')"><UiSelect v-model="f.register_id" :options="registers.map((r: any) => ({ value: r.id, label: r.name }))" /></UiField>
            <UiButton type="submit" variant="primary" icon="check" block :loading="busy" :disabled="!ready">{{ $t('سجّل') }}</UiButton>
          </form>
        </section>

        <div class="stack">
          <section v-if="d.inbox.length" class="panel">
            <div class="panel-head"><h2>{{ $t('رسايل محتاجة نظرة') }}</h2><span class="caption t-3">{{ d.inbox.length }}</span></div>
            <div class="panel-body flush">
              <div v-for="m in d.inbox" :key="m.id" class="wd-msg">
                <p class="wd-msg-text" dir="auto">{{ m.text }}</p>
                <span class="caption t-3">{{ m.sender }}، {{ fmtTime(m.received_at) }}<template v-if="m.wallet_name">، {{ m.wallet_name }}</template><template v-if="m.parsed?.amount">، {{ $t('فهمت {0}', [fmtMoney(m.parsed.amount, cur)]) }}</template></span>
                <div class="row" style="gap:6px">
                  <UiButton size="sm" variant="outline" @click="fromMessage(m)">{{ $t('سجّلها') }}</UiButton>
                  <UiButton size="sm" variant="ghost" @click="ignore(m)">{{ $t('تجاهل') }}</UiButton>
                </div>
              </div>
            </div>
          </section>

          <section class="panel">
            <div class="panel-head"><h2>{{ $t('بيحصل دلوقتي') }}</h2><span class="caption t-3">{{ $t('بيتحدّث كل 5 ثواني') }}</span></div>
            <div class="panel-body flush">
              <p v-if="!d.ops.length" class="nf-none">{{ $t('مفيش عمليات النهارده لسه. سجّل من الخانة اللي جنبك، أو وصّل موبايل المحافظ من الإعداد وهتظهر هنا لوحدها.') }}</p>
              <div v-for="o in d.ops.slice(0, 60)" :key="o.id" class="wd-op" :class="{ void: o.status === 'void', fresh: fresh.has(o.id) }" :style="{ '--tint': kindOf(o.wallet_kind).tint }">
                <span class="wd-op-bar" aria-hidden="true"></span>
                <span class="tr-main">
                  <span class="sm"><strong>{{ OP_LABEL()[o.op] }}</strong> {{ fmtMoney(o.amount, cur) }}<template v-if="o.fee">، {{ $t('عمولة {0}', [fmtNum(o.fee, 2)]) }}</template></span>
                  <span class="caption t-2">{{ o.wallet_name }}<template v-if="o.counterparty">، <span dir="ltr">{{ o.counterparty }}</span></template><template v-if="o.counterparty_name">، {{ o.counterparty_name }}</template></span>
                  <span class="caption t-3">{{ fmtTime(o.created_at) }}، {{ o.code }}<template v-if="o.source === 'message'">، {{ $t('من الرسالة') }}</template><template v-else-if="o.source === 'sheet'">، {{ $t('من الشيت') }}</template><template v-else>، {{ o.by_label }}</template><template v-if="o.status === 'void'">، {{ $t('اتلغت') }}</template></span>
                </span>
                <span class="tr-num" :class="o.cash_effect > 0 ? 't-ok' : o.cash_effect < 0 ? 't-bad' : 't-3'">{{ o.cash_effect ? (o.cash_effect > 0 ? '+' : '−') + fmtNum(Math.abs(o.cash_effect), 2) : '' }}</span>
                <UiMenu v-if="o.status === 'done' && can('wallet.record')" :items="opMenu(o)" align="end"><template #trigger><UiButton size="sm" variant="ghost" icon="dots" :aria-label="$t('خيارات {0}', [o.code])" /></template></UiMenu>
              </div>
            </div>
          </section>
        </div>
      </div>
    </template>
  </div>
</template>
<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiButton, UiEmpty, UiField, UiInput, UiMenu, UiSelect, UiSkeleton, fmtMoney, fmtNum, prompt, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { dayText } from '../bookings';
import { toNum } from '../contractors';
import { OP_LABEL, cashWord, kindOf, opsFor } from '../wallets';
import '../bookings.css';
import '../nursery.css';
import '../day.css';
import '../trades.css';

/** The wallets desk: the lines with their balances, the counter to record on, and what the shop's phone hears as it happens. */
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const d = ref<any>(null); const busy = ref(false); const registers = ref<any[]>([]); const fresh = ref(new Set<string>());
const amountBox = ref<HTMLInputElement | null>(null);
const f = reactive<any>({ wallet_id: '', op: 'send', amount: '', fee: '', counterparty: '', register_id: '', inbox_id: null });
const feeAuto = ref(true);
const wallet = computed(() => d.value?.wallets.find((w: any) => w.id === f.wallet_id) || null);
const ops = computed(() => (wallet.value ? opsFor(wallet.value.kind) : ['send']));
const hasFee = computed(() => ['send', 'cash_out', 'topup', 'bill'].includes(f.op));
const hand = computed(() => cashWord(f.op, toNum(f.amount), hasFee.value ? toNum(f.fee) : 0));
const ready = computed(() => !!f.wallet_id && toNum(f.amount) > 0 && !busy.value && (f.op !== 'cash_out' || toNum(f.fee) < toNum(f.amount)));
const fmtTime = (s: string) => new Date(s).toLocaleTimeString('ar-EG', { hour: 'numeric', minute: '2-digit', timeZone: me.value?.tenant.timezone || 'Africa/Cairo' });
const listening = (w: any) => (d.value?.devices || []).some((x: any) => x.wallet_ids.includes(w.id) && x.last_seen_at && Date.now() - new Date(x.last_seen_at).getTime() < 15 * 60_000);

let seen = new Set<string>();
async function load() {
  try {
    const x = await api.get('/api/v1/wallets/desk');
    const ids = new Set<string>(x.ops.map((o: any) => o.id));
    if (seen.size) { const n = [...ids].filter((id) => !seen.has(id)); if (n.length) { fresh.value = new Set(n); setTimeout(() => (fresh.value = new Set()), 4000); const m = x.ops.find((o: any) => o.id === n[0]); if (m?.source === 'message') toast.info(t('{0} {1} من الرسالة', [OP_LABEL()[m.op], fmtMoney(m.amount, cur.value)])); } }
    seen = ids; d.value = x;
    if (!f.wallet_id && x.wallets[0]) pickWallet(x.wallets[0]);
  } catch (e) { if (!d.value) toast.error(errText(e)); }
}
function pickWallet(w: any) { f.wallet_id = w.id; feeAuto.value = true; if (!opsFor(w.kind).includes(f.op)) f.op = opsFor(w.kind)[0]; quote(); nextTick(() => amountBox.value?.focus()); }
let qt: any = null;
function quote() {
  clearTimeout(qt);
  qt = setTimeout(async () => {
    if (!feeAuto.value || !f.wallet_id || !(toNum(f.amount) > 0) || !hasFee.value) { if (feeAuto.value && !(toNum(f.amount) > 0)) f.fee = ''; return; }
    try { const r = await api.get('/api/v1/wallets/quote' + qs({ wallet_id: f.wallet_id, op: f.op, amount: toNum(f.amount) })); if (feeAuto.value) f.fee = String(r.fee); } catch { /* the fee stays as typed */ }
  }, 180);
}
async function save() {
  busy.value = true;
  try {
    const o = await api.post('/api/v1/wallets/ops', { wallet_id: f.wallet_id, op: f.op, amount: toNum(f.amount), fee: hasFee.value && f.fee !== '' ? toNum(f.fee) : null, counterparty: f.counterparty.trim() || null, register_id: f.register_id || null, inbox_id: f.inbox_id });
    toast.success(t('{0} اتسجلت، {1}', [o.code, hand.value.tone === 'none' ? t('من غير كاش') : `${hand.value.label} ${fmtMoney(hand.value.value, cur.value)}`]));
    Object.assign(f, { amount: '', fee: '', counterparty: '', inbox_id: null }); feeAuto.value = true;
    await load(); nextTick(() => amountBox.value?.focus());
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
function fromMessage(m: any) {
  const w = d.value.wallets.find((x: any) => x.id === m.wallet_id) || wallet.value;
  if (w) pickWallet(w);
  const kind = w?.kind || 'other';
  f.op = m.parsed?.dir === 'in' ? (kind === 'instapay' || kind === 'bank' ? 'receive' : 'cash_out') : opsFor(kind)[0];
  f.amount = m.parsed?.amount ? String(m.parsed.amount) : ''; f.counterparty = m.parsed?.counterparty || ''; f.inbox_id = m.id; feeAuto.value = true; quote();
}
async function ignore(m: any) { try { await api.post(`/api/v1/wallets/inbox/${m.id}/ignore`); await load(); } catch (e) { toast.error(errText(e)); } }
function opMenu(o: any) {
  const kinds = opsFor(o.wallet_kind).filter((k) => k !== o.op);
  return [
    ...kinds.map((k) => ({ label: t('ده كان {0}', [OP_LABEL()[k]]), action: () => retype(o, k) })),
    { label: t('الغي العملية'), icon: 'trash', danger: true, action: () => voidOp(o) },
  ];
}
async function retype(o: any, op: string) { try { await api.post(`/api/v1/wallets/ops/${o.id}/retype`, { op }); toast.success(t('اتغيّرت لـ {0}', [OP_LABEL()[op]])); await load(); } catch (e) { toast.error(errText(e)); } }
async function voidOp(o: any) {
  const why = await prompt({ title: t('تلغي {0}؟', [o.code]), label: t('ليه؟'), placeholder: t('اتسجلت غلط'), confirmLabel: t('الغيها'), danger: true });
  if (why === null) return;
  try { await api.post(`/api/v1/wallets/ops/${o.id}/void`, { reason: why.trim() || t('اتسجلت غلط') }); await load(); } catch (e) { toast.error(errText(e)); }
}
let poll: any = null;
onMounted(async () => {
  await load(); poll = setInterval(load, 5000);
  try { registers.value = (await api.get('/api/v1/pos/boot')).registers || []; f.register_id = registers.value.find((r: any) => r.open_shifts > 0)?.id || registers.value[0]?.id || ''; } catch { registers.value = []; }
});
onBeforeUnmount(() => clearInterval(poll));
</script>
<style>
.bh-dd2{display:block;font-size:var(--fs-sm);font-weight:400;color:var(--ink-2)}
.wd-lines{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:12px}
.wd-line{position:relative;display:flex;flex-direction:column;gap:4px;text-align:start;padding:14px 16px 16px;border-radius:var(--r-3);border:1px solid var(--line);background:var(--tile);color:var(--ink);font:inherit;cursor:pointer;min-height:112px;overflow:hidden;transition:border-color .15s,box-shadow .15s}
.wd-line::before{content:"";position:absolute;inset:0 0 auto;height:4px;background:var(--tint)}
.wd-line:hover{border-color:color-mix(in srgb,var(--tint) 55%,var(--line))}
.wd-line.on{border-color:var(--tint);box-shadow:0 0 0 2px color-mix(in srgb,var(--tint) 40%,transparent)}
.wd-line:focus-visible{outline:2px solid var(--brand);outline-offset:2px}
.wd-chip{position:absolute;inset-inline-end:14px;top:16px;width:26px;height:20px;border-radius:4px;background:linear-gradient(135deg,color-mix(in srgb,var(--tint) 70%,#fff),color-mix(in srgb,var(--tint) 30%,#000));opacity:.85}
.wd-chip::after{content:"";position:absolute;inset:5px 7px;border:1px solid rgba(255,255,255,.55);border-radius:2px}
.wd-line-top{display:flex;align-items:center;gap:8px;padding-inline-end:36px}
.wd-live{font-size:11px;font-weight:700;color:var(--ok);display:inline-flex;align-items:center;gap:4px}
.wd-live::before{content:"";width:7px;height:7px;border-radius:50%;background:var(--ok);box-shadow:0 0 0 3px color-mix(in srgb,var(--ok) 25%,transparent)}
.wd-bal{font-size:var(--fs-h2, 26px);font-weight:700;line-height:1.2;font-family:var(--mono, inherit)}
.wd-limit{height:4px;border-radius:999px;background:var(--tile-2);overflow:hidden;margin-top:4px}
.wd-limit>span{display:block;height:100%;background:var(--tint)}
.wd-grid{display:grid;grid-template-columns:minmax(300px,420px) minmax(0,1fr);gap:18px;align-items:start}
.wd-ops{display:flex;flex-wrap:wrap;gap:8px}
.wd-amount{display:flex;flex-direction:column;gap:4px}
.wd-amount-in{font:inherit;font-size:clamp(30px,5vw,42px);font-weight:700;padding:8px 14px;border:1px solid var(--line);border-radius:var(--r-2);background:var(--tile-2);color:var(--ink);text-align:end;width:100%;min-height:64px}
.wd-amount-in:focus{outline:none;border-color:var(--brand);box-shadow:0 0 0 3px color-mix(in srgb,var(--brand) 25%,transparent)}
.wd-quick{display:flex;flex-wrap:wrap;gap:6px}
.wd-hand{display:flex;justify-content:space-between;align-items:baseline;padding:12px 16px;border-radius:var(--r-2);background:var(--tile-2);font-size:var(--fs-h3)}
.wd-hand.in{background:color-mix(in srgb,var(--ok) 12%,var(--tile))}
.wd-hand.out{background:color-mix(in srgb,var(--warn) 16%,var(--tile))}
.wd-hand b{font-size:1.3em}
.wd-msg{display:flex;flex-direction:column;gap:6px;padding:12px 18px;border-top:1px solid var(--line)}
.wd-msg:first-child{border-top:0}
.wd-msg-text{margin:0;font-size:var(--fs-sm);line-height:1.6;background:var(--tile-2);border-radius:var(--r-2);padding:8px 10px}
.wd-op{position:relative;display:flex;align-items:center;gap:12px;padding:10px 18px;border-top:1px solid var(--line);min-height:56px}
.wd-op:first-child{border-top:0}
.wd-op-bar{position:absolute;inset-inline-start:0;top:10px;bottom:10px;width:3px;border-radius:2px;background:var(--tint)}
.wd-op.void{opacity:.5}
.wd-op.void .sm{text-decoration:line-through}
.wd-op.fresh{animation:wdIn 1.6s ease-out}
@keyframes wdIn{from{background:color-mix(in srgb,var(--brand) 18%,transparent)}to{background:transparent}}
@media (prefers-reduced-motion:reduce){.wd-op.fresh{animation:none}}
@media (max-width:980px){.wd-grid{grid-template-columns:1fr}}
</style>
