<template>
  <div class="stack lg">
    <PageHeader :title="$t('التصوير والطباعة')" :description="$t('احسب، حصّل أو سيبها شغلانة بميعاد — والورق بيتخصم من المخزون.')" />
    <UiSkeleton v-if="!p" :lines="8" />
    <div v-else class="pc-grid">
      <!-- the calculator -->
      <section class="panel">
        <div class="panel-body stack pc-calc">
          <div class="pc-nums">
            <div class="pc-num">
              <label for="pc-pages">{{ $t('عدد الوشوش') }}</label>
              <div class="pc-step"><button type="button" :aria-label="$t('أقل')" @click="bump('pages', -1)">−</button><input id="pc-pages" v-model.number="s.pages" type="number" min="1" dir="ltr" inputmode="numeric" /><button type="button" :aria-label="$t('أكتر')" @click="bump('pages', 1)">+</button></div>
            </div>
            <div class="pc-num">
              <label for="pc-copies">{{ $t('عدد النسخ') }}</label>
              <div class="pc-step"><button type="button" :aria-label="$t('أقل')" @click="bump('copies', -1)">−</button><input id="pc-copies" v-model.number="s.copies" type="number" min="1" dir="ltr" inputmode="numeric" /><button type="button" :aria-label="$t('أكتر')" @click="bump('copies', 1)">+</button></div>
            </div>
          </div>
          <div class="pc-seg" role="radiogroup" :aria-label="$t('اللون')">
            <button type="button" role="radio" :aria-checked="!s.color" :class="{ on: !s.color }" @click="s.color = false">{{ $t('أبيض وأسود') }} <span class="num">{{ fmtNum(p.print.bw) }}</span></button>
            <button type="button" role="radio" :aria-checked="s.color" :class="{ on: s.color }" @click="s.color = true">{{ $t('ألوان') }} <span class="num">{{ fmtNum(p.print.color) }}</span></button>
          </div>
          <div class="pc-row2">
            <div class="pc-seg" role="radiogroup" :aria-label="$t('الوش')">
              <button type="button" role="radio" :aria-checked="s.sides === 1" :class="{ on: s.sides === 1 }" @click="s.sides = 1">{{ $t('وش واحد') }}</button>
              <button type="button" role="radio" :aria-checked="s.sides === 2" :class="{ on: s.sides === 2 }" @click="s.sides = 2">{{ $t('وشين') }}</button>
            </div>
            <div class="pc-seg" role="radiogroup" :aria-label="$t('المقاس')">
              <button type="button" role="radio" :aria-checked="s.size === 'A4'" :class="{ on: s.size === 'A4' }" @click="s.size = 'A4'">A4</button>
              <button type="button" role="radio" :aria-checked="s.size === 'A3'" :class="{ on: s.size === 'A3' }" @click="s.size = 'A3'">A3</button>
            </div>
          </div>
          <fieldset class="vci-set"><legend>{{ $t('التجليد') }}</legend>
            <div class="vci-chips"><button v-for="(l, k) in BINDING()" :key="k" type="button" class="bk-chip" :class="{ on: s.binding === k }" :aria-pressed="s.binding === k" @click="s.binding = k">{{ l }}<span v-if="k !== 'none'" class="pc-cp num">{{ fmtNum(p.print[k]) }}</span></button></div>
          </fieldset>
          <UiSwitch v-model="s.lamination" :label="$t('تغليف (سلوفان) — {0} للفرخ', [fmtNum(p.print.lamination)])" />
          <UiField :label="$t('اسم الشغلانة (اختياري)')" v-slot="x"><UiInput :id="x.id" v-model="s.title" :placeholder="$t('ملزمة كيمياء')" /></UiField>

          <!-- what it comes to -->
          <div class="pc-bill" aria-live="polite">
            <div v-for="(pt, i) in q.parts" :key="i" class="bk-sum"><span>{{ pt.label }}</span><span class="num">{{ fmtMoney(pt.amount, cur) }}</span></div>
            <div v-if="s.copies > 1" class="bk-sum"><span>{{ $t('النسخة') }}</span><span class="num">{{ fmtMoney(q.per_copy, cur) }} × {{ s.copies }}</span></div>
            <div class="bk-sum big"><span>{{ $t('الحساب') }}</span><span class="num">{{ fmtMoney(q.total, cur) }}</span></div>
            <span class="caption t-3">{{ $t('{0} فرخ ورق', [q.sheets]) }}</span>
          </div>

          <div class="pc-ways">
            <UiSelect v-model="pay.method" :options="METHODS()" :aria-label="$t('طريقة الدفع')" />
            <UiSelect v-if="registers.length > 1" v-model="pay.register_id" :options="registers.map((r: any) => ({ value: r.id, label: r.name }))" :aria-label="$t('الخزنة')" />
            <UiButton v-if="can('pos.sell')" variant="primary" icon="cash" :disabled="!pay.register_id" :loading="busy === 'now'" @click="now">{{ $t('حصّل {0}', [fmtMoney(q.total, cur)]) }}</UiButton>
            <UiButton variant="outline" icon="clock" @click="later = !later">{{ $t('سيبها شغلانة') }}</UiButton>
          </div>
          <div v-if="later" class="pc-later stack">
            <div class="form-grid">
              <UiField :label="$t('اسم العميل')" v-slot="x"><UiInput :id="x.id" v-model="j.name" /></UiField>
              <UiField :label="$t('الموبايل')" :hint="$t('يوصله واتساب لما تجهز')" v-slot="x"><UiInput :id="x.id" v-model="j.phone" type="tel" dir="ltr" inputmode="tel" /></UiField>
            </div>
            <div class="vci-chips" role="group" :aria-label="$t('تجهز إمتى')">
              <button v-for="o in DUE" :key="o.k" type="button" class="bk-chip" :class="{ on: j.due === o.k }" :aria-pressed="j.due === o.k" @click="j.due = o.k">{{ o.label }}</button>
            </div>
            <UiButton variant="primary" icon="check" :disabled="j.name.trim().length < 2" :loading="busy === 'later'" @click="queue">{{ $t('ضيفها للطابور') }}</UiButton>
          </div>
        </div>
      </section>

      <!-- the queue -->
      <section class="panel">
        <div class="panel-head"><h2>{{ $t('الطابور') }}</h2><span class="caption t-3">{{ jobs ? $t('{0} شغلانة', [jobs.length]) : '' }}</span></div>
        <div class="panel-body flush">
          <UiSkeleton v-if="!jobs" :lines="4" style="padding:18px" />
          <p v-else-if="!jobs.length" class="nf-none">{{ $t('مفيش شغلانات مستنية.') }}</p>
          <div v-for="x in jobs || []" :key="x.id" class="pc-job" :class="{ late: x.status === 'queued' && x.due_at && Date.parse(x.due_at) < nowMs }">
            <div class="stack grow" style="gap:2px;min-width:0">
              <div class="row" style="gap:8px"><strong class="sm">{{ x.customer_label || x.code }}</strong><UiBadge :tone="JOB_TONE[x.status]" dot>{{ JOB_STATUS()[x.status] }}</UiBadge></div>
              <span class="caption t-2">{{ specLine(x.spec) }}</span>
              <span class="caption" :class="x.status === 'queued' && x.due_at && Date.parse(x.due_at) < nowMs ? 't-bad' : 't-3'">{{ x.due_at ? $t('تجهز {0}', [stamp(x.due_at)]) : x.code }}</span>
            </div>
            <span class="num sm">{{ fmtMoney(x.total, cur) }}</span>
            <div class="pc-job-act">
              <UiButton v-if="x.status === 'queued'" size="sm" variant="outline" :loading="busy === x.id" @click="ready(x)">{{ $t('جاهزة') }}</UiButton>
              <UiButton v-if="can('pos.sell')" size="sm" :variant="x.status === 'ready' ? 'primary' : 'ghost'" :disabled="!pay.register_id" :loading="busy === `c${x.id}`" @click="charge(x)">{{ $t('سلّم وحصّل') }}</UiButton>
            </div>
          </div>
        </div>
      </section>
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiBadge, UiButton, UiField, UiInput, UiSelect, UiSkeleton, UiSwitch, fmtMoney, fmtNum, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { METHODS, stampIn } from '../bookings';
import { BINDING, JOB_STATUS, JOB_TONE, printQuote, specLine } from '../books';
import '../bookings.css';
import '../nursery.css';
import '../books.css';

/** The copier's counter: the price as you set the job, charged now or queued with a time to pick up. */
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
const stamp = (s: any) => stampIn(s, tz.value);
const p = ref<any>(null); const busy = ref(''); const nowMs = ref(Date.now());
const s = reactive<any>({ pages: 1, copies: 1, color: false, sides: 1, size: 'A4', binding: 'none', lamination: false, title: '' });
const q = computed(() => (p.value ? printQuote(p.value.print, s) : { faces: 0, sheets: 0, per_copy: 0, total: 0, parts: [] }));
function bump(k: 'pages' | 'copies', n: number) { s[k] = Math.max(1, (Number(s[k]) || 1) + n); }
const spec = () => ({ pages: Math.max(1, Number(s.pages) || 1), copies: Math.max(1, Number(s.copies) || 1), color: s.color, sides: s.sides, size: s.size, binding: s.binding, lamination: s.lamination, title: s.title.trim() || null });
const registers = ref<any[]>([]); const pay = reactive({ method: 'cash', register_id: '' });
function reset() { Object.assign(s, { pages: 1, copies: 1, color: false, sides: 1, size: 'A4', binding: 'none', lamination: false, title: '' }); later.value = false; Object.assign(j, { name: '', phone: '', due: '1h' }); }
async function now() {
  busy.value = 'now';
  try { const r = await api.post('/api/v1/book/print', { spec: spec(), now: true, register_id: pay.register_id, payments: [{ method: pay.method, amount: q.value.total }] }); toast.success(t('اتحصّل — فاتورة {0}', [r.sale.code])); reset(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
const later = ref(false); const j = reactive({ name: '', phone: '', due: '1h' });
const DUE = [{ k: '1h', label: t('بعد ساعة') }, { k: '2h', label: t('بعد ساعتين') }, { k: 'eve', label: t('بالليل') }, { k: 'tmr', label: t('بكرة الصبح') }];
function dueAt(k: string): string {
  const n = new Date();
  if (k === '1h') return new Date(n.getTime() + 3600000).toISOString();
  if (k === '2h') return new Date(n.getTime() + 7200000).toISOString();
  // a clock time in the shop's own timezone: today 8 pm, or tomorrow 10 am
  const day = (plus: number) => { const d = new Date(n.getTime() + plus * 86400000); return d.toLocaleDateString('en-CA', { timeZone: tz.value }); };
  const at = (d: string, hh: number) => { const guess = new Date(`${d}T${String(hh).padStart(2, '0')}:00:00Z`); const off = new Date(guess.toLocaleString('en-US', { timeZone: tz.value })).getTime() - new Date(guess.toLocaleString('en-US', { timeZone: 'UTC' })).getTime(); return new Date(guess.getTime() - off).toISOString(); };
  return k === 'eve' ? at(day(0), 20) : at(day(1), 10);
}
async function queue() {
  busy.value = 'later';
  try { const r = await api.post('/api/v1/book/print', { spec: spec(), now: false, customer_label: j.name.trim(), phone: j.phone.trim() || null, due_at: dueAt(j.due) }); toast.success(t('اتضافت للطابور — {0}', [r.job.code])); reset(); await loadJobs(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
const jobs = ref<any[] | null>(null);
async function loadJobs() { try { jobs.value = (await api.get('/api/v1/book/print/jobs?tab=open')).items; } catch (e) { toast.error(errText(e)); jobs.value = []; } }
async function ready(x: any) { busy.value = x.id; try { await api.post(`/api/v1/book/print/${x.id}/ready`, {}); toast.success(t('جاهزة — اتبعتله')); await loadJobs(); } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; } }
async function charge(x: any) {
  busy.value = `c${x.id}`;
  try { const r = await api.post(`/api/v1/book/print/${x.id}/charge`, { register_id: pay.register_id, payments: [{ method: pay.method, amount: x.total }] }); toast.success(t('اتسلّمت — فاتورة {0}', [r.sale.code])); await loadJobs(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
let tick: any = null;
onMounted(async () => {
  try { p.value = (await api.get('/api/v1/book/setup')).settings; } catch (e) { toast.error(errText(e)); }
  loadJobs();
  try { registers.value = (await api.get('/api/v1/pos/boot')).registers || []; pay.register_id = registers.value.find((r: any) => r.open_shifts > 0)?.id || registers.value[0]?.id || ''; } catch { /* no till */ }
  tick = setInterval(() => { nowMs.value = Date.now(); }, 30000);
});
onBeforeUnmount(() => clearInterval(tick));
</script>
<style>
.pc-grid{display:grid;grid-template-columns:minmax(0,1.1fr) minmax(0,1fr);gap:20px;align-items:start}
.pc-calc{gap:18px}
.pc-nums{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:14px}
.pc-num{min-width:0}
.pc-num label{display:block;margin-bottom:6px;font-size:var(--fs-sm);font-weight:600}
.pc-step{display:flex;align-items:stretch;border:1px solid var(--line-strong);border-radius:var(--r-2);overflow:hidden;background:var(--tile)}
.pc-step button{flex:none;width:52px;border:0;background:var(--tile-2);color:var(--ink);font-size:22px;cursor:pointer}
.pc-step button:hover{background:var(--tile-3)}
.pc-step input{flex:1;min-width:0;width:100%;height:56px;border:0;background:transparent;color:var(--ink);text-align:center;font-size:26px;font-weight:700;font-variant-numeric:tabular-nums}
.pc-step input::-webkit-outer-spin-button,.pc-step input::-webkit-inner-spin-button{-webkit-appearance:none;margin:0}
.pc-step input{-moz-appearance:textfield;appearance:textfield}
.pc-step:focus-within{outline:2px solid var(--focus, var(--brand));outline-offset:1px}
.pc-seg{display:flex;border:1px solid var(--line-strong);border-radius:var(--r-2);overflow:hidden}
.pc-seg button{flex:1;min-height:44px;border:0;border-inline-start:1px solid var(--line);background:var(--tile);color:var(--ink-2);font-size:var(--fs-sm);cursor:pointer}
.pc-seg button:first-child{border-inline-start:0}
.pc-seg button.on{background:var(--brand);color:var(--brand-ink);font-weight:600}
.pc-seg .num{opacity:.75;margin-inline-start:4px;font-variant-numeric:tabular-nums}
.pc-row2{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:14px}
.pc-cp{margin-inline-start:6px;opacity:.7}
.vci-set{border:0;margin:0;padding:0}
.vci-set legend{padding:0;margin-bottom:8px;font-size:var(--fs-sm);font-weight:600}
.vci-chips{display:flex;flex-wrap:wrap;gap:8px}
.pc-bill{display:flex;flex-direction:column;gap:6px;padding:14px 16px;border-radius:var(--r-2);background:var(--tile-2)}
.pc-ways{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px;align-items:center}
.pc-later{padding:14px;border:1px dashed var(--line-strong);border-radius:var(--r-2)}
.pc-job{display:flex;align-items:center;gap:12px;padding:12px 18px;border-top:1px solid var(--line)}
.pc-job:first-of-type{border-top:0}
.pc-job.late{box-shadow:inset 3px 0 0 var(--bad)}
.pc-job .num{font-variant-numeric:tabular-nums;white-space:nowrap}
.pc-job-act{display:flex;flex-direction:column;gap:6px}
@media (max-width:980px){.pc-grid{grid-template-columns:1fr}}
@media (max-width:480px){.pc-row2{grid-template-columns:1fr}}
</style>
