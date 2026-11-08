<template>
  <div class="stack lg">
    <PageHeader :title="$t('الصالة دلوقتي')" :description="$t('كل جهاز وعداده. دوس على الجهاز تشغّله أو تغيّر فردي وزوجي أو تضيف طلبات أو تقفل الحساب.')">
      <template #actions><UiButton v-if="can('gaming.manage')" variant="outline" icon="sliders" to="/gaming/setup">{{ $t('الأجهزة والأسعار') }}</UiButton></template>
    </PageHeader>
    <dl class="vh-sum" :aria-busy="!d">
      <div><dt>{{ $t('شغالين دلوقتي') }}</dt><dd>{{ d ? running.length : '–' }} <span class="bh-dd2">{{ d ? $t('من {0} جهاز', [d.devices.length]) : '' }}</span></dd></div>
      <div><dt>{{ $t('على العدادات دلوقتي') }}</dt><dd>{{ d ? fmtMoney(running.reduce((s: number, x: any) => s + liveTotal(x.session), 0), cur) : '–' }}</dd></div>
      <div><dt>{{ $t('جلسات اتقفلت النهارده') }}</dt><dd>{{ d ? d.counts.sessions : '–' }}</dd></div>
      <div v-if="can('report.view') || can('pos.sell')"><dt>{{ $t('دخل النهارده') }}</dt><dd>{{ d ? fmtMoney(d.counts.total, cur) : '–' }}</dd></div>
    </dl>
    <UiEmpty v-if="d && !d.devices.length" icon="gamepad" :title="$t('ضيف أجهزة الصالة')" :text="$t('كل جهاز بسعر الساعة فردي وزوجي ومالتي.')">
      <UiButton v-if="can('gaming.manage')" variant="primary" icon="plus" to="/gaming/setup">{{ $t('الأجهزة والأسعار') }}</UiButton>
    </UiEmpty>
    <div class="gb-grid">
      <button v-for="x in d?.devices || []" :key="x.id" type="button" class="gb-tile" :class="[x.session ? 'on' : x.status === 'maintenance' ? 'off' : 'free', { late: x.session && x.session.ends_at && Date.parse(x.session.ends_at) <= tick }]" :disabled="x.status === 'maintenance'" @click="pick(x)">
        <span class="gb-name">{{ x.name }}</span>
        <template v-if="x.session">
          <span class="gb-clock">{{ clock(x.session) }}</span>
          <span class="gb-meta">{{ MODE()[x.session.mode] }}<template v-if="x.session.label">، {{ x.session.label }}</template></span>
          <span class="gb-amount">{{ fmtMoney(liveTotal(x.session), cur) }}</span>
          <span v-if="x.session.ends_at" class="gb-left">{{ Date.parse(x.session.ends_at) <= tick ? $t('الوقت خلص') : $t('فاضل {0}', [left(x.session)]) }}</span>
        </template>
        <span v-else class="gb-free">{{ x.status === 'maintenance' ? $t('صيانة') : $t('فاضي') }}</span>
      </button>
    </div>
    <section v-if="d?.recent.length" class="panel">
      <div class="panel-head"><h2>{{ $t('آخر الجلسات') }}</h2></div>
      <div class="panel-body flush">
        <div v-for="s in d.recent" :key="s.id" class="nf-row"><span class="grow sm">{{ s.device_name }}<template v-if="s.label">، {{ s.label }}</template></span><span class="caption t-3">{{ $t('{0} دقيقة', [s.minutes]) }}، {{ fmtTime(s.closed_at) }}</span><span class="sm tr-num">{{ fmtMoney(s.total, cur) }}</span></div>
      </div>
    </section>

    <UiDrawer :open="!!sel" :title="sel?.name || ''" :subtitle="sel?.session ? `${sel.session.code}، ${$t('من {0}', [fmtTime(sel.session.started_at)])}` : $t('فاضي')" width="520px" @close="sel = null">
      <div v-if="sel" class="stack">
        <template v-if="!sel.session">
          <span class="sm t-2">{{ $t('عدد اللعيبة') }}</span>
          <div class="gb-modes"><button v-for="m in MODES" :key="m" type="button" class="gb-mode" :class="{ on: st.mode === m }" @click="st.mode = m"><b>{{ MODE()[m] }}</b><span>{{ $t('{0} للساعة', [fmtNum(sel.rates[m])]) }}</span></button></div>
          <UiField :label="$t('مين بيلعب (اختياري)')"><UiInput v-model="st.label" /></UiField>
          <span class="sm t-2">{{ $t('الوقت') }}</span>
          <div class="vci-chips"><button v-for="m in [0, 30, 60, 120]" :key="m" type="button" class="bk-chip" :class="{ on: st.fixed === m }" @click="st.fixed = m">{{ m ? $t('{0} دقيقة', [m]) : $t('مفتوح') }}</button></div>
          <UiButton variant="primary" icon="play" block :loading="busy" @click="startIt">{{ $t('شغّل العداد') }}</UiButton>
        </template>
        <template v-else>
          <div class="gb-big"><span class="gb-clock">{{ clock(sel.session) }}</span><span class="gb-amount">{{ fmtMoney(liveTotal(sel.session), cur) }}</span></div>
          <span class="sm t-2">{{ $t('غيّر عدد اللعيبة') }}</span>
          <div class="gb-modes"><button v-for="m in MODES" :key="m" type="button" class="gb-mode" :class="{ on: sel.session.mode === m }" :disabled="busy" @click="switchTo(m)"><b>{{ MODE()[m] }}</b><span>{{ $t('{0} للساعة', [fmtNum(sel.rates[m])]) }}</span></button></div>
          <section>
            <div class="row" style="align-items:center"><span class="sm t-2 grow">{{ $t('الطلبات') }}</span><span class="sm tr-num">{{ fmtMoney(sel.session.items_amount, cur) }}</span></div>
            <div v-for="i in sel.session.items" :key="i.variant_id" class="nf-row"><span class="grow sm">{{ i.name }}</span>
              <UiButton size="sm" variant="ghost" icon="minus" :aria-label="$t('شيل واحد {0}', [i.name])" @click="addItem(i.variant_id, -1)" /><span class="tr-num sm">{{ fmtNum(i.qty) }}</span>
              <UiButton size="sm" variant="ghost" icon="plus" :aria-label="$t('زوّد واحد {0}', [i.name])" @click="addItem(i.variant_id, 1)" /></div>
            <div class="gb-menu"><button v-for="m in menu" :key="m.variant_id" type="button" class="gb-item" @click="addItem(m.variant_id, 1)"><span>{{ m.name }}</span><b>{{ fmtNum(m.price) }}</b></button></div>
          </section>
          <div class="tr-sum"><span>{{ $t('الوقت') }} <b>{{ fmtMoney(sel.session.time_amount, cur) }}</b></span><span>{{ $t('الطلبات') }} <b>{{ fmtMoney(sel.session.items_amount, cur) }}</b></span></div>
          <UiField :label="$t('الدفع')"><UiSelect v-model="pay.method" :options="[{ value: 'cash', label: $t('كاش') }, { value: 'wallet', label: $t('محفظة') }, { value: 'card', label: $t('فيزا') }]" /></UiField>
          <UiField v-if="registers.length > 1" :label="$t('الخزنة')"><UiSelect v-model="pay.register_id" :options="registers.map((r: any) => ({ value: r.id, label: r.name }))" /></UiField>
          <UiButton variant="primary" icon="check" block :loading="busy" :disabled="!pay.register_id || !can('pos.sell')" @click="closeIt">{{ $t('اقفل الحساب ({0})', [fmtMoney(liveTotal(sel.session), cur)]) }}</UiButton>
          <UiButton variant="ghost" icon="close" block @click="cancelIt">{{ $t('اتفتح غلط') }}</UiButton>
        </template>
      </div>
    </UiDrawer>
  </div>
</template>
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiButton, UiDrawer, UiEmpty, UiField, UiInput, UiSelect, fmtMoney, fmtNum, fmtTime, prompt, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import '../bookings.css';
import '../nursery.css';
import '../day.css';
import '../trades.css';

/** The lounge right now: each console's clock and tab, ticking every second; a tap starts it, switches it, adds orders or closes the bill. */
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const MODES = ['single', 'double', 'multi'] as const;
const MODE = () => ({ single: t('فردي'), double: t('زوجي'), multi: t('مالتي') } as Record<string, string>);
const d = ref<any>(null); const busy = ref(false); const tick = ref(Date.now()); let skew = 0;
const running = computed(() => (d.value?.devices || []).filter((x: any) => x.session));
async function load() {
  try { const r = await api.get('/api/v1/gaming/board'); skew = Date.parse(r.now) - Date.now(); d.value = r; if (sel.value) sel.value = r.devices.find((x: any) => x.id === sel.value.id) || null; }
  catch (e) { if (!d.value) toast.error(errText(e)); }
}
const now = () => tick.value + skew;
/** the same sum the server makes (src/modules/gaming/core.ts timeCharge), ticking on the screen */
function liveTime(s: any) {
  const set = d.value?.settings || { min_minutes: 15, round_to: 5 };
  let raw = 0, amount = 0;
  for (const g of s.segments || []) { const m = Math.max(0, ((g.to ? Date.parse(g.to) : now()) - Date.parse(g.from)) / 60000); raw += m; amount += (m * g.rate) / 60; }
  const billed = Math.max(set.min_minutes, Math.ceil(Math.ceil(raw) / set.round_to) * set.round_to);
  const last = (s.segments || [])[(s.segments || []).length - 1];
  if (last && billed > raw) amount += ((billed - raw) * last.rate) / 60;
  return Math.round(amount * 100) / 100;
}
const liveTotal = (s: any) => Math.round((liveTime(s) + (s.items_amount || 0)) * 100) / 100;
function clock(s: any) { const sec = Math.max(0, Math.floor((now() - Date.parse(s.started_at)) / 1000)); const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), x = sec % 60; return `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}`; }
function left(s: any) { const m = Math.ceil((Date.parse(s.ends_at) - now()) / 60000); return t('{0} دقيقة', [m]); }
const sel = ref<any>(null); const st = reactive({ mode: 'single', label: '', fixed: 0 }); const menu = ref<any[]>([]);
const registers = ref<any[]>([]); const pay = reactive({ method: 'cash', register_id: '' });
function pick(x: any) { sel.value = x; Object.assign(st, { mode: 'single', label: '', fixed: 0 }); }
async function act(fn: () => Promise<any>) { busy.value = true; try { await fn(); await load(); } catch (e) { toast.error(errText(e)); } finally { busy.value = false; } }
const startIt = () => act(() => api.post('/api/v1/gaming/sessions', { device_id: sel.value.id, mode: st.mode, label: st.label || null, fixed_minutes: st.fixed || null }));
const switchTo = (m: string) => act(() => api.post(`/api/v1/gaming/sessions/${sel.value.session.id}/mode`, { mode: m }));
const addItem = (variant: string, qty: number) => act(() => api.post(`/api/v1/gaming/sessions/${sel.value.session.id}/items`, { variant_id: variant, qty }));
async function closeIt() {
  const s = sel.value.session;
  await act(async () => { const r = await api.post(`/api/v1/gaming/sessions/${s.id}/close`, { register_id: pay.register_id, payments: [{ method: pay.method, amount: null }] }); toast.success(r.sale ? t('اتقفل، فاتورة {0} بـ {1}', [r.sale.code, fmtMoney(r.sale.total, cur.value)]) : t('اتقفل')); sel.value = null; });
}
async function cancelIt() {
  const reason = await prompt({ title: t('الجلسة اتفتحت غلط؟'), label: t('السبب'), confirmLabel: t('الغيها'), danger: true });
  if (!reason || reason.trim().length < 3) return;
  await act(async () => { await api.post(`/api/v1/gaming/sessions/${sel.value.session.id}/cancel`, { reason: reason.trim() }); sel.value = null; });
}
let poll: any = null; let tk: any = null;
onMounted(async () => {
  load(); poll = setInterval(load, 30000); tk = setInterval(() => (tick.value = Date.now()), 1000);
  try { menu.value = (await api.get('/api/v1/gaming/menu')).items.slice(0, 24); } catch { menu.value = []; }
  try { registers.value = (await api.get('/api/v1/pos/boot')).registers || []; pay.register_id = registers.value.find((r: any) => r.open_shifts > 0)?.id || registers.value[0]?.id || ''; } catch { registers.value = []; }
});
onBeforeUnmount(() => { clearInterval(poll); clearInterval(tk); });
</script>
<style>
.bh-dd2{font-size:var(--fs-sm);font-weight:400;color:var(--ink-2)}
.gb-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:14px}
.gb-tile{display:flex;flex-direction:column;gap:6px;align-items:flex-start;text-align:start;padding:16px;border-radius:var(--r-3);border:1px solid var(--line);background:var(--tile);color:var(--ink);font:inherit;cursor:pointer;min-height:150px;position:relative;overflow:hidden}
.gb-tile.on{border-color:var(--brand);box-shadow:0 0 0 1px var(--brand),0 0 24px color-mix(in srgb,var(--brand) 30%,transparent)}
.gb-tile.late{border-color:var(--bad);box-shadow:0 0 0 2px var(--bad)}
.gb-tile.off{opacity:.55;cursor:not-allowed}
.gb-tile:focus-visible{outline:3px solid var(--brand);outline-offset:2px}
.gb-name{font-family:var(--display);font-weight:700;font-size:var(--fs-h3)}
.gb-clock{font-family:var(--mono, monospace);font-size:30px;font-weight:700;font-variant-numeric:tabular-nums;letter-spacing:.02em}
.gb-meta{font-size:var(--fs-sm);color:var(--ink-2)}
.gb-amount{font-weight:800;font-size:var(--fs-h3);color:var(--brand-text, var(--brand));font-variant-numeric:tabular-nums}
.gb-left{font-size:var(--fs-caption);color:var(--warn)}
.gb-tile.late .gb-left{color:var(--bad);font-weight:700}
.gb-free{margin-top:auto;color:var(--ink-3)}
.gb-modes{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
.gb-mode{display:flex;flex-direction:column;gap:2px;padding:12px;border-radius:var(--r-2);border:1px solid var(--line);background:var(--tile);color:var(--ink);font:inherit;cursor:pointer;min-height:56px}
.gb-mode.on{border-color:var(--brand);background:color-mix(in srgb,var(--brand) 12%,var(--tile))}
.gb-mode span{font-size:var(--fs-caption);color:var(--ink-2)}
.gb-big{display:flex;justify-content:space-between;align-items:baseline;padding:14px 16px;border-radius:var(--r-3);background:var(--tile-2)}
.gb-menu{display:grid;grid-template-columns:repeat(auto-fill,minmax(120px,1fr));gap:8px;margin-top:8px}
.gb-item{display:flex;justify-content:space-between;gap:6px;padding:10px;border-radius:var(--r-2);border:1px solid var(--line);background:var(--tile);color:var(--ink);font:inherit;font-size:var(--fs-sm);cursor:pointer;min-height:44px}
.vci-chips{display:flex;flex-wrap:wrap;gap:8px}
</style>
