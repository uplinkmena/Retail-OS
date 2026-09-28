<template>
  <div class="kd">
    <header class="kd-head">
      <strong class="kd-title">{{ $t('المطبخ') }}</strong>
      <div class="kd-chips">
        <button type="button" class="kd-chip" :class="{ on: !station }" @click="station = ''">{{ $t('كل المحطات') }}</button>
        <button v-for="s in d?.stations || []" :key="s.id" type="button" class="kd-chip" :class="{ on: station === s.id }" @click="station = s.id">{{ s.name }}</button>
      </div>
      <div class="grow"></div>
      <span class="kd-clock num">{{ clock }}</span>
      <button type="button" class="kd-chip" :class="{ on: sound }" :aria-pressed="sound" @click="sound = !sound">{{ sound ? $t('الصوت شغّال') : $t('الصوت مقفول') }}</button>
      <UiButton size="sm" variant="ghost" to="/">{{ $t('خروج') }}</UiButton>
    </header>

    <UiAlert v-if="error" tone="danger" style="margin:16px">{{ error }}</UiAlert>
    <div class="kd-cols">
      <section v-for="col in COLS" :key="col.key" class="kd-col">
        <h2 class="kd-col-h">{{ col.label }} <span class="num">{{ list(col.key).length }}</span></h2>
        <article v-for="tk in list(col.key)" :key="tk.id" class="kd-t" :class="[tk.status, { late: late(tk), void: isVoid(tk) }]">
          <header class="kd-t-h">
            <strong class="num kd-no">#{{ tk.code }}</strong>
            <span class="grow kd-label">{{ tk.label }}</span>
            <span class="num kd-age">{{ age(tk) }}</span>
          </header>
          <span v-if="tk.station && !station" class="caption kd-station">{{ tk.station }}</span>
          <ul class="kd-items">
            <li v-for="(it, i) in tk.items" :key="i" :class="{ gone: it.void }">
              <strong class="num">{{ fmtNum(it.qty, 2) }}×</strong> <span>{{ it.name }}</span>
              <span v-if="it.seat" class="kd-seat">{{ $t('كرسي {0}', [it.seat]) }}</span>
              <div v-if="it.note" class="kd-note">{{ it.note }}</div>
            </li>
          </ul>
          <p v-if="tk.note" class="kd-note big">{{ tk.note }}</p>
          <footer v-if="can('kitchen.bump')" class="kd-t-f">
            <template v-if="isVoid(tk)"><UiButton block @click="bump(tk, 'served')">{{ $t('تمام، شفته') }}</UiButton></template>
            <template v-else-if="tk.status === 'new'"><UiButton variant="primary" block @click="bump(tk, 'preparing')">{{ $t('ابدأ') }}</UiButton><UiButton @click="bump(tk, 'ready')">{{ $t('جاهز') }}</UiButton></template>
            <template v-else-if="tk.status === 'preparing'"><UiButton variant="primary" block @click="bump(tk, 'ready')">{{ $t('جاهز') }}</UiButton><UiButton variant="ghost" @click="bump(tk, 'new')">{{ $t('رجوع') }}</UiButton></template>
            <template v-else><UiButton block @click="bump(tk, 'served')">{{ $t('اتقدّم') }}</UiButton><UiButton variant="ghost" @click="bump(tk, 'preparing')">{{ $t('رجوع') }}</UiButton></template>
          </footer>
        </article>
        <p v-if="!list(col.key).length" class="kd-empty">{{ col.empty }}</p>
      </section>
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { UiAlert, UiButton, fmtNum, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { can } from '../session';
import { t } from '../../i18n';

/**
 * The screen over the pass. Three columns — new, cooking, ready — oldest first, a ticket turning red when it
 * has waited longer than the kitchen said it should, and a short sound when a new one arrives. It asks the
 * server every few seconds; a kitchen with a bad line still sees the last board it had.
 */
const d = ref<any>(null); const error = ref(''); const station = ref(readStation()); const sound = ref(true);
const now = ref(Date.now()); const seen = new Set<string>(); let first = true;
const COLS = [
  { key: 'new', label: t('جديد'), empty: t('مفيش طلبات جديدة') },
  { key: 'preparing', label: t('بيتجهّز'), empty: t('مفيش حاجة على النار') },
  { key: 'ready', label: t('جاهز للتقديم'), empty: t('مفيش أطباق مستنية') },
];
function readStation() { try { return localStorage.getItem('ros.kitchen.station') || ''; } catch { return ''; } }
watch(station, (v) => { try { localStorage.setItem('ros.kitchen.station', v); } catch { /* this visit only */ } load(); });

const isVoid = (tk: any) => tk.items.every((i: any) => i.void);
const list = (status: string) => (d.value?.tickets || []).filter((tk: any) => (status === 'new' ? tk.status === 'new' : tk.status === status));
const minutes = (tk: any) => Math.max(0, Math.floor((now.value - new Date(tk.created_at).getTime()) / 60000));
const late = (tk: any) => tk.status !== 'ready' && minutes(tk) >= (d.value?.late_minutes || 15);
const age = (tk: any) => { const m = minutes(tk); return m < 60 ? `${m}′` : `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`; };
const clock = computed(() => new Date(now.value).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }));

async function load() {
  try {
    d.value = await api.get(`/api/v1/kitchen${qs({ station_id: station.value || undefined })}`);
    error.value = '';
    const fresh = d.value.tickets.filter((tk: any) => tk.status === 'new' && !seen.has(tk.id));
    for (const tk of d.value.tickets) seen.add(tk.id);
    if (!first && fresh.length && sound.value) beep();
    first = false;
  } catch (e) { error.value = errText(e); }
}
async function bump(tk: any, to: string) {
  try { await api.post(`/api/v1/kitchen/${tk.id}/bump`, { to }); await load(); }
  catch (e) { toast.error(errText(e)); }
}
function beep() {
  try {
    const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
    const o = ctx.createOscillator(); const g = ctx.createGain();
    o.connect(g); g.connect(ctx.destination); o.frequency.value = 880; g.gain.value = 0.15;
    o.start(); o.stop(ctx.currentTime + 0.25);
  } catch { /* no sound on this device */ }
}
let poll: any = null; let tick: any = null;
onMounted(() => { load(); poll = setInterval(() => { if (!document.hidden) load(); }, 5000); tick = setInterval(() => (now.value = Date.now()), 15000); });
onBeforeUnmount(() => { clearInterval(poll); clearInterval(tick); });
</script>
<style>
.kd{min-height:100vh;background:var(--ground);color:var(--ink);display:flex;flex-direction:column}
.kd-head{display:flex;align-items:center;gap:12px;padding:10px 16px;background:var(--tile);border-bottom:1px solid var(--line);flex-wrap:wrap}
.kd-title{font-family:var(--display);font-size:22px}
.kd-chips{display:flex;gap:6px;overflow-x:auto;scrollbar-width:none}
.kd-chip{flex:none;height:34px;padding:0 14px;border-radius:var(--r-pill);border:1px solid var(--line);background:var(--tile);color:var(--ink-2);font-size:var(--fs-sm)}
.kd-chip.on{background:var(--brand);border-color:var(--brand);color:var(--brand-ink)}
.kd-clock{font-size:20px;font-weight:700}
.kd-cols{flex:1;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;padding:12px;align-items:start}
.kd-col{display:flex;flex-direction:column;gap:10px;min-width:0}
.kd-col-h{font-size:16px;display:flex;gap:8px;align-items:center;margin:0;padding:4px 2px}
.kd-col-h .num{background:var(--tile-2);border-radius:var(--r-pill);padding:0 10px;font-size:14px}
.kd-t{background:var(--tile);border:2px solid var(--line);border-radius:var(--r-3);padding:12px;display:flex;flex-direction:column;gap:8px}
.kd-t.preparing{border-color:var(--brand)}
.kd-t.ready{border-color:var(--ok);background:var(--ok-soft)}
.kd-t.late{border-color:var(--bad);box-shadow:0 0 0 3px var(--bad-soft)}
.kd-t.void{border-style:dashed;border-color:var(--bad)}
.kd-t-h{display:flex;align-items:center;gap:8px}
.kd-no{font-size:18px}
.kd-label{font-weight:700;font-size:17px}
.kd-age{font-weight:700;padding:2px 8px;border-radius:var(--r-pill);background:var(--tile-2)}
.kd-t.late .kd-age{background:var(--bad);color:#fff}
.kd-station{color:var(--ink-3)}
.kd-items{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px;font-size:17px}
.kd-items li.gone{text-decoration:line-through;color:var(--bad)}
.kd-seat{white-space:nowrap;display:inline-block;margin-inline-start:6px;font-size:12px;padding:1px 6px;border-radius:var(--r-pill);background:var(--tile-2)}
.kd-note{margin:2px 0 0;font-size:14px;color:var(--warn);font-weight:600}
.kd-note.big{font-size:15px}
.kd-t-f{display:flex;gap:8px}
.kd-t-f .ui-btn{height:44px;font-size:16px}
.kd-empty{color:var(--ink-3);text-align:center;padding:24px 0}
@media (max-width:900px){.kd-cols{grid-template-columns:1fr}}
</style>
