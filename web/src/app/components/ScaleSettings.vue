<template>
  <section class="panel">
    <div class="panel-head"><h2>{{ $t('الميزان على الكاشير') }}</h2></div>
    <div class="panel-body stack">
      <p class="sm t-2" style="margin:0">{{ $t('ميزان متوصل بالكمبيوتر بكابل (RS-232 أو USB): لما تدوس على صنف بيتباع بالكيلو، الوزن اللي على الميزان بينزل في الخانة لوحده. للجزارة والمحمصة والبقالة والفاكهة.') }}</p>
      <UiAlert v-if="!desk && !hasSerial()" tone="warning">{{ $t('المتصفح ده مش بيقرا الميزان. افتح الكاشير من Chrome أو Edge على الكمبيوتر اللي الميزان متوصل بيه.') }}</UiAlert>
      <template v-else>
        <div class="tr-grid2">
          <UiField v-if="desk" :label="$t('المنفذ')" :hint="ports.length ? '' : $t('مش لاقي منافذ. وصّل الميزان وركّب تعريف كابل USB لو محتاج، وبعدين دوّر تاني.')">
            <div class="row" style="gap:8px"><UiSelect v-model="f.port" :options="(ports.length ? ports : [f.port]).map((p) => ({ value: p, label: p }))" /><UiButton variant="ghost" icon="refresh" :aria-label="$t('دوّر تاني')" @click="loadPorts" /></div>
          </UiField>
          <UiField v-else :label="$t('المنفذ')"><UiButton variant="outline" icon="scale" @click="pickPort">{{ webPicked ? $t('اتختار، غيّره') : $t('اختار منفذ الميزان') }}</UiButton></UiField>
          <UiField :label="$t('السرعة (Baud)')"><UiSelect v-model="f.baud" :options="[1200, 2400, 4800, 9600, 19200, 38400].map((b) => ({ value: b, label: String(b) }))" /></UiField>
          <UiField :label="$t('البيانات')"><UiSelect v-model="f.frame" :options="FRAMES" /></UiField>
          <UiField :label="$t('الميزان بيبعت إمتى')"><UiSelect v-model="f.request" :options="REQS" /></UiField>
          <UiField :label="$t('الوزن بيوصل بـ')"><UiSelect v-model="f.unit" :options="[{ value: 'kg', label: $t('كيلو') }, { value: 'g', label: $t('جرام') }]" /></UiField>
        </div>
        <UiSwitch v-model="f.auto" :label="$t('اقرا الوزن لوحده أول ما الخانة تفتح')" />
        <div class="row" style="gap:8px;flex-wrap:wrap;align-items:center">
          <UiButton variant="outline" icon="scale" :loading="trying" @click="tryRead">{{ $t('جرّب: اقرا الوزن دلوقتي') }}</UiButton>
          <span v-if="tryOut" class="sm" :class="tryOut.bad ? 't-bad' : 't-ok'" role="status">{{ tryOut.text }}</span>
        </div>
        <div class="row" style="justify-content:flex-end;gap:8px">
          <UiButton v-if="on" variant="ghost" @click="save(false)">{{ $t('اقفل الميزان') }}</UiButton>
          <UiButton variant="primary" icon="check" :loading="busy" @click="save(true)">{{ on ? $t('احفظ') : $t('شغّل الميزان') }}</UiButton>
        </div>
      </template>
    </div>
  </section>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { UiAlert, UiButton, UiField, UiSelect, UiSwitch, fmtNum, toast } from '../../ui';
import { api, errText } from '../../api';
import { loadMe, me } from '../session';
import { t } from '../../i18n';
import { SCALE_ERR, hasSerial, readScaleNow, saveWebScale, webScale } from '../scale';
import '../trades.css';

/** Settings › «الميزان»: a scale on the cable — its port, speed and frame, whether it needs asking — tried before it is switched on. */
const desk = computed(() => me.value?.edition === 'desktop');
const FRAMES = [{ value: '8N1', label: '8 بت، من غير Parity' }, { value: '7E1', label: '7 بت، Even' }, { value: '7O1', label: '7 بت، Odd' }, { value: '8E1', label: '8 بت، Even' }];
const REQS = computed(() => [{ value: 'none', label: t('لوحده على طول (أغلب الموازين)') }, { value: 'W', label: t('لما نبعتله W') }, { value: 'P', label: t('لما نبعتله P') }, { value: 'ENQ', label: t('لما نبعتله ENQ') }, { value: 'SI', label: t('لما نبعتله SI') }, { value: 'R', label: t('لما نبعتله R') }]);
const f = reactive<any>({ port: 'COM3', baud: 9600, frame: '8N1', request: 'none', unit: 'kg', auto: true });
const on = ref(false); const ports = ref<string[]>([]); const busy = ref(false); const trying = ref(false); const tryOut = ref<{ text: string; bad: boolean } | null>(null); const webPicked = ref(false);
const frameOf = (k: string) => ({ data_bits: Number(k[0]) as 7 | 8, parity: k[1] === 'E' ? 'Even' : k[1] === 'O' ? 'Odd' : 'None' });
async function loadPorts() { try { ports.value = (await api.get('/api/v1/scale/ports')).ports; if (ports.value.length && !ports.value.includes(f.port)) f.port = ports.value[0]; } catch { ports.value = []; } }
async function pickPort() { try { await (navigator as any).serial.requestPort(); webPicked.value = true; } catch { /* the owner closed the list */ } }
function body(onNow: boolean) { const fr = frameOf(f.frame); return { on: onNow, port: f.port, baud: Number(f.baud), data_bits: fr.data_bits, parity: fr.parity, stop_bits: 'One', request: f.request, unit: f.unit, auto: f.auto }; }
function toWeb(onNow: boolean) { const fr = frameOf(f.frame); Object.assign(webScale, { on: onNow, baud: Number(f.baud), data_bits: fr.data_bits, parity: fr.parity.toLowerCase(), stop_bits: 1, request: f.request, unit: f.unit, auto: f.auto }); }
async function tryRead() {
  trying.value = true; tryOut.value = null;
  try {
    if (desk.value) { const r = await api.put('/api/v1/scale', body(on.value || true)); show(r.test); if (!on.value) await api.put('/api/v1/scale', body(false)); }
    else { const keep = { ...webScale }; toWeb(true); const r = await readScaleNow(); Object.assign(webScale, keep); show(r); }
  } catch (e) { toast.error(errText(e)); } finally { trying.value = false; }
}
function show(r: any) { tryOut.value = !r || r.error ? { text: t(SCALE_ERR[r?.error] || SCALE_ERR.read_failed), bad: true } : { text: t('الميزان بيقول {0} كيلو{1}', [fmtNum(r.kg, 3), r.stable ? '' : t('، ولسه بيتظبط')]), bad: false }; }
async function save(onNow: boolean) {
  busy.value = true;
  try {
    if (desk.value) { const r = await api.put('/api/v1/scale', body(onNow)); if (onNow && r.test) show(r.test); }
    else { toWeb(onNow); saveWebScale(); }
    on.value = onNow; await loadMe(); toast.success(onNow ? t('الميزان اشتغل على الكاشير') : t('الميزان اتقفل'));
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
onMounted(async () => {
  if (desk.value) {
    try { const c = await api.get('/api/v1/scale'); on.value = !!c.on; Object.assign(f, { port: c.port, baud: c.baud, frame: `${c.data_bits}${c.parity === 'Even' ? 'E' : c.parity === 'Odd' ? 'O' : 'N'}1`, request: c.request, unit: c.unit, auto: c.auto }); } catch { /* defaults */ }
    loadPorts();
  } else {
    on.value = webScale.on; Object.assign(f, { baud: webScale.baud, frame: `${webScale.data_bits}${webScale.parity === 'even' ? 'E' : webScale.parity === 'odd' ? 'O' : 'N'}1`, request: webScale.request, unit: webScale.unit, auto: webScale.auto });
    try { webPicked.value = !!(await (navigator as any).serial?.getPorts())?.length; } catch { webPicked.value = false; }
  }
});
</script>
