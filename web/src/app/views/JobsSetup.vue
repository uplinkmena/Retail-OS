<template>
  <div class="stack lg">
    <PageHeader :title="$t('إعداد الورشة')" :description="$t('حرفتك، مراحل الشغل، العربون، واللي الورشة بتعمله وبكام.')" />
    <UiSkeleton v-if="!d" :lines="8" />
    <template v-else>
      <section class="panel">
        <div class="panel-head"><h2>{{ $t('الحرفة') }}</h2><span class="caption t-3">{{ $t('اختار واحدة أو أكتر') }}</span></div>
        <div class="panel-body stack">
          <div class="js-trades" role="group" :aria-label="$t('الحرفة')">
            <button v-for="tr in d.trades" :key="tr.key" type="button" class="js-trade" :class="{ on: f.trades.includes(tr.key) }" :aria-pressed="f.trades.includes(tr.key)" :disabled="!can('job.manage')" @click="toggleTrade(tr.key)">
              <UiIcon :name="ICON[tr.key]" :size="22" /><strong class="sm">{{ tr.ar }}</strong><span class="caption t-3">{{ HINT()[tr.key] }}</span>
            </button>
          </div>
          <p class="caption t-3" style="margin:0">{{ $t('أول ما تختار حرفة، أصنافها ومراحلها بتتجهز لوحدها — وتعدّلها براحتك تحت.') }}</p>
          <div class="form-grid">
            <UiField :label="$t('العربون %')" :hint="$t('من إجمالي عرض السعر، وبيتحسب لوحده')" v-slot="x"><UiInput :id="x.id" v-model="f.deposit_pct" type="number" min="0" max="100" dir="ltr" :disabled="!can('job.manage')" /></UiField>
            <UiField :label="$t('نص الضمان')" :hint="$t('بيتطبع تحت عرض السعر')" v-slot="x"><UiInput :id="x.id" v-model="f.warranty_text" :placeholder="$t('ضمان سنة على التركيب')" :disabled="!can('job.manage')" /></UiField>
          </div>
          <div v-for="tr in f.trades" :key="tr" class="stack" style="gap:6px">
            <span class="dv-label">{{ $t('مراحل شغل {0}', [TRADE()[tr]]) }}</span>
            <div class="js-stages">
              <template v-for="(s, i) in f.stages[tr]" :key="i">
                <span class="js-stage"><input v-model="f.stages[tr][i]" :aria-label="$t('المرحلة {0}', [i + 1])" :disabled="!can('job.manage')" /><button v-if="f.stages[tr].length > 1 && can('job.manage')" type="button" class="vv-x" :aria-label="$t('شيل المرحلة {0}', [i + 1])" @click="f.stages[tr].splice(i, 1)"><UiIcon name="close" :size="12" /></button></span>
                <UiIcon v-if="i < f.stages[tr].length - 1" name="chevron" :size="14" class="t-3 js-arrow" />
              </template>
              <span class="js-stage end"><UiIcon name="check" :size="14" />{{ $t('جاهزة') }}</span>
              <UiButton v-if="f.stages[tr].length < 8 && can('job.manage')" size="sm" variant="ghost" icon="plus" @click="f.stages[tr].push('')">{{ $t('مرحلة') }}</UiButton>
            </div>
          </div>
          <div v-if="can('job.manage')" class="row"><span class="grow"></span><UiButton variant="primary" icon="check" :loading="busy === 'settings'" :disabled="!f.trades.length" @click="saveSettings">{{ $t('حفظ') }}</UiButton></div>
        </div>
      </section>

      <section class="panel">
        <div class="panel-head"><h2>{{ $t('اللي الورشة بتعمله') }}</h2><UiButton v-if="can('job.manage') && f.trades.length" size="sm" variant="outline" icon="plus" @click="openItem()">{{ $t('صنف') }}</UiButton></div>
        <div class="panel-body flush">
          <p v-if="!d.items.length" class="nf-none">{{ $t('اختار حرفتك فوق واحفظ — الأصناف هتتجهز لوحدها.') }}</p>
          <div v-for="tr in tradesWithItems" :key="tr" class="js-group">
            <h3 v-if="f.trades.length > 1 || tr !== f.trades[0]" class="pf-gh">{{ TRADE()[tr] }}</h3>
            <ul class="blx">
              <li v-for="it in d.items.filter((x: any) => x.trade === tr)" :key="it.id" class="js-item" :class="{ off: it.status !== 'active' }">
                <MeasureSketch :kind="it.sketch" :pricing="it.pricing" :width="it.pricing === 'metre' ? 300 : 120" :height="100" :divisions="it.sketch === 'opening' ? 2 : 1" size="sm" />
                <span class="jb-main"><strong class="sm">{{ it.name }}<span v-if="it.status !== 'active'" class="caption t-3"> · {{ $t('موقوف') }}</span></strong>
                  <span class="caption t-3">{{ PRICING()[it.pricing] }}<template v-if="it.min_charge"> · {{ $t('أقل حساب {0}', [fmtNum(it.min_charge)]) }}</template><template v-if="it.options.length"> · {{ it.options.map((o: any) => o.label).join('، ') }}</template></span></span>
                <span class="num sm">{{ fmtMoney(it.price, cur) }} <span class="caption t-3">/ {{ UNIT()[it.pricing] }}</span></span>
                <UiButton v-if="can('job.manage')" size="sm" variant="ghost" icon="edit" :aria-label="$t('عدّل {0}', [it.name])" @click="openItem(it)" />
              </li>
            </ul>
          </div>
        </div>
      </section>
    </template>

    <UiModal :open="iOpen" :title="it.id ? $t('تعديل الصنف') : $t('صنف جديد')" @close="iOpen = false">
      <div class="stack">
        <div class="form-grid">
          <UiField :label="$t('الاسم')" v-slot="x"><UiInput :id="x.id" v-model="it.name" :placeholder="$t('شباك سحاب')" /></UiField>
          <UiField v-if="f.trades.length > 1" :label="$t('الحرفة')" v-slot="x"><UiSelect :id="x.id" v-model="it.trade" :options="f.trades.map((k: string) => ({ value: k, label: TRADE()[k] }))" /></UiField>
          <UiField :label="$t('التسعير')" v-slot="x"><UiSelect :id="x.id" v-model="it.pricing" :options="Object.entries(PRICING()).map(([value, label]) => ({ value, label }))" /></UiField>
          <UiField :label="$t('السعر')" :hint="$t('للوحدة: المتر أو القطعة أو الساعة')" v-slot="x"><UiInput :id="x.id" v-model="it.price" type="number" min="0" dir="ltr" /></UiField>
          <UiField :label="$t('أقل حساب للقطعة')" :hint="$t('الشباك الصغير مايطلعش بملاليم')" v-slot="x"><UiInput :id="x.id" v-model="it.min_charge" type="number" min="0" dir="ltr" /></UiField>
          <UiField :label="$t('الرسمة')" v-slot="x"><UiSelect :id="x.id" v-model="it.sketch" :options="Object.entries(SKETCH()).map(([value, label]) => ({ value, label }))" /></UiField>
          <UiField :label="$t('ضمان (شهور)')" v-slot="x"><UiInput :id="x.id" v-model="it.warranty_months" type="number" min="0" dir="ltr" /></UiField>
        </div>
        <fieldset class="pcg-set">
          <legend>{{ $t('الخيارات') }}</legend>
          <p class="caption t-3" style="margin:0">{{ $t('لون، زجاج، خشب، تشطيب… كل اختيار ممكن يزوّد نسبة من السعر أو مبلغ للقطعة.') }}</p>
          <div v-for="(g, gi) in it.options" :key="gi" class="js-opt">
            <div class="row" style="gap:8px"><UiInput v-model="g.label" :placeholder="$t('اللون')" :aria-label="$t('اسم الخيار {0}', [gi + 1])" style="max-width:200px" /><span class="grow"></span><button type="button" class="vv-x" :aria-label="$t('شيل الخيار {0}', [g.label || gi + 1])" @click="it.options.splice(gi, 1)"><UiIcon name="trash" :size="14" /></button></div>
            <div v-for="(c, ci) in g.choices" :key="ci" class="js-choice">
              <UiInput v-model="c.label" :placeholder="$t('أبيض')" :aria-label="$t('الاختيار {0}', [ci + 1])" />
              <UiInput v-model="c.pct" type="number" dir="ltr" :aria-label="$t('نسبة زيادة {0}', [c.label || ci + 1])" placeholder="%" />
              <UiInput v-model="c.add" type="number" dir="ltr" :aria-label="$t('مبلغ زيادة {0}', [c.label || ci + 1])" :placeholder="$t('مبلغ')" />
              <button type="button" class="vv-x" :aria-label="$t('شيل {0}', [c.label || ci + 1])" @click="g.choices.splice(ci, 1)"><UiIcon name="close" :size="12" /></button>
            </div>
            <UiButton size="sm" variant="ghost" icon="plus" @click="g.choices.push({ label: '', pct: 0, add: 0 })">{{ $t('اختيار') }}</UiButton>
          </div>
          <UiButton size="sm" icon="plus" :disabled="it.options.length >= 8" @click="it.options.push({ key: `o${Date.now()}`, label: '', choices: [{ label: '', pct: 0, add: 0 }] })">{{ $t('خيار جديد') }}</UiButton>
        </fieldset>
        <UiSwitch v-if="it.id" :model-value="it.status === 'active'" :label="$t('شغال (بيظهر في عرض السعر)')" @update:model-value="(v: boolean) => (it.status = v ? 'active' : 'archived')" />
      </div>
      <template #footer><UiButton variant="primary" icon="check" :disabled="it.name.trim().length < 2" :loading="busy === 'item'" @click="saveItem">{{ $t('حفظ') }}</UiButton></template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiButton, UiField, UiIcon, UiInput, UiModal, UiSelect, UiSkeleton, UiSwitch, fmtMoney, fmtNum, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { TRADE, PRICING, UNIT, SKETCH } from '../jobs';
import MeasureSketch from '../components/MeasureSketch.vue';
import '../books.css';
import '../vet.css';
import '../jobs.css';

/** The workshop's trade (or trades), the stages its work goes through, the deposit, and the catalogue of what it makes with the options that change the price. */
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const ICON: Record<string, string> = { aluminium: 'layers', metal: 'tool', carpentry: 'box', general: 'sliders' };
const HINT = (): Record<string, string> => ({ aluminium: t('شبابيك وأبواب وواجهات بالمتر'), metal: t('أبواب وبوابات وشبك ودرابزين'), carpentry: t('أبواب ودواليب ومطابخ'), general: t('أي شغل بالساعة أو القطعة أو المتر') });
const d = ref<any>(null); const busy = ref('');
const f = reactive<any>({ trades: [], deposit_pct: '50', warranty_text: '', stages: {} });
const tradesWithItems = computed(() => [...new Set((d.value?.items || []).map((x: any) => x.trade as string))].sort((a: any, b: any) => f.trades.indexOf(a) - f.trades.indexOf(b)) as string[]);
function toggleTrade(k: string) { const i = f.trades.indexOf(k); if (i >= 0) f.trades.splice(i, 1); else { f.trades.push(k); if (!f.stages[k]?.length) f.stages[k] = [...(d.value.default_stages[k] || [])]; } }
async function load() {
  d.value = await api.get('/api/v1/jobs/setup');
  const s = d.value.settings;
  Object.assign(f, { trades: [...s.trades], deposit_pct: String(s.deposit_pct), warranty_text: s.warranty_text || '', stages: Object.fromEntries(Object.entries(s.stages).map(([k, v]: any) => [k, [...v]])) });
}
async function saveSettings() {
  busy.value = 'settings';
  const stages: any = {}; for (const k of f.trades) stages[k] = (f.stages[k] || []).map((x: string) => x.trim()).filter(Boolean);
  try { await api.put('/api/v1/jobs/settings', { trades: f.trades, deposit_pct: Number(f.deposit_pct) || 0, stages, warranty_text: f.warranty_text.trim() || null }); toast.success(t('اتحفظ')); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
const iOpen = ref(false); const it = reactive<any>({ options: [] });
function openItem(x?: any) {
  Object.assign(it, x ? { id: x.id, trade: x.trade, name: x.name, pricing: x.pricing, price: String(x.price), min_charge: String(x.min_charge || ''), sketch: x.sketch, warranty_months: String(x.warranty_months || 0), status: x.status, options: JSON.parse(JSON.stringify(x.options || [])) }
    : { id: '', trade: f.trades[0], name: '', pricing: 'm2', price: '', min_charge: '', sketch: 'opening', warranty_months: '0', status: 'active', options: [] });
  iOpen.value = true;
}
async function saveItem() {
  busy.value = 'item';
  const body = { trade: it.trade, name: it.name.trim(), pricing: it.pricing, price: Number(it.price) || 0, min_charge: Number(it.min_charge) || 0, sketch: it.sketch, warranty_months: Number(it.warranty_months) || 0, status: it.status,
    options: it.options.filter((g: any) => g.label.trim()).map((g: any) => ({ key: g.key || g.label.trim(), label: g.label.trim(), choices: g.choices.filter((c: any) => c.label.trim()).map((c: any) => ({ label: c.label.trim(), pct: Number(c.pct) || 0, add: Number(c.add) || 0 })) })) };
  try { if (it.id) await api.put(`/api/v1/jobs/items/${it.id}`, body); else await api.post('/api/v1/jobs/items', body); iOpen.value = false; toast.success(t('اتحفظ')); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
onMounted(() => load().catch((e) => toast.error(errText(e))));
</script>
<style>
.js-trades{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px}
.js-trade{display:flex;flex-direction:column;align-items:flex-start;gap:4px;padding:14px;border:1.5px solid var(--line);border-radius:var(--r-2);background:var(--tile);text-align:start;color:var(--ink-2)}
.js-trade:hover:not(:disabled){border-color:var(--line-strong)}
.js-trade.on{border-color:var(--brand);background:var(--brand-soft);color:var(--ink)}
.js-stages{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
.js-stage{display:inline-flex;align-items:center;gap:4px;height:36px;padding:0 6px 0 10px;border:1px solid var(--line-strong);border-radius:999px;background:var(--tile)}
.js-stage input{width:120px;border:0;background:transparent;color:var(--ink);font-size:var(--fs-sm)}
.js-stage input:focus{outline:none}
.js-stage.end{border-color:transparent;background:var(--ok-soft);color:var(--ok);padding:0 12px;font-size:var(--fs-sm)}
.js-arrow{transform:rotate(180deg)}
[dir="ltr"] .js-arrow{transform:none}
.dv-label{font-weight:600;font-size:var(--fs-sm);color:var(--ink-2)}
.js-group + .js-group{border-top:1px solid var(--line)}
.pf-gh{display:flex;align-items:baseline;gap:8px;margin:0;padding:12px 18px 6px;font-size:var(--fs-sm);font-weight:600;color:var(--ink-2)}
.js-item{display:grid;grid-template-columns:120px minmax(0,1fr) auto auto;gap:14px;align-items:center;padding:10px 18px}
.js-item.off{opacity:.6}
.pcg-set{border:1px solid var(--line);border-radius:var(--r-2);padding:12px 14px 14px;margin:0;display:flex;flex-direction:column;gap:10px;min-width:0}
.pcg-set legend{padding:0 6px;font-weight:600;font-size:var(--fs-sm)}
.js-opt{display:flex;flex-direction:column;gap:6px;padding:10px;border-radius:var(--r-2);background:var(--tile-2)}
.js-choice{display:grid;grid-template-columns:minmax(0,1fr) 80px 100px 32px;gap:6px;align-items:center}
@media (max-width:640px){.js-item{grid-template-columns:minmax(0,1fr) auto}.js-item .msk{display:none}}
</style>
