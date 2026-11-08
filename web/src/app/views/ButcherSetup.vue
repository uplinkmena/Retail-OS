<template>
  <div class="stack lg">
    <PageHeader :title="$t('إعداد الجزارة')" :description="$t('القطعيات الجاهزة، قوالب التشفية، وخدمات التجهيز اللي بتتحسب على الكيلو.')" />

    <section class="panel">
      <div class="panel-head"><h2>{{ $t('ابدأ بقايمة جاهزة') }}</h2></div>
      <div class="panel-body stack">
        <p class="sm t-2" style="margin:0">{{ $t('اختار اللي بتبيعه، ونضيف القطعيات بأسمائها المعروفة، بتتباع بالكيلو، ومعاها قالب التشفية وخدمات التجهيز. الأسعار بتكتبها الصبح من «أسعار النهارده».') }}</p>
        <UiSkeleton v-if="!s" :lines="3" />
        <div v-else class="tr-grid2">
          <label v-for="k in s.starter" :key="k.kind" class="tr-card bs-kind" :class="{ on: picked.includes(k.kind) }">
            <span class="row" style="gap:10px;align-items:center">
              <input v-model="picked" type="checkbox" :value="k.kind" class="bs-check" />
              <strong>{{ k.category }}</strong>
              <span v-if="k.have" class="tr-chip ok">{{ k.have === k.cuts.length ? $t('موجودة كلها') : $t('موجود {0} من {1}', [k.have, k.cuts.length]) }}</span>
            </span>
            <span class="caption t-2">{{ k.cuts.join('، ') }}</span>
            <span class="caption t-3">{{ $t('التجهيز: {0}', [k.prep_options.map((o: any) => o.name).join('، ')]) }}</span>
          </label>
        </div>
        <div><UiButton variant="primary" icon="plus" :disabled="!picked.length || !can('butcher.manage')" :loading="busy === 'starter'" @click="runStarter">{{ $t('ضيف المختار') }}</UiButton></div>
      </div>
    </section>

    <section class="panel">
      <div class="panel-head"><h2>{{ $t('قوالب التشفية') }}</h2><UiButton v-if="can('butcher.manage')" size="sm" variant="outline" icon="plus" @click="editPlan(null)">{{ $t('قالب جديد') }}</UiButton></div>
      <div class="panel-body flush">
        <p v-if="s && !s.plans.length" class="nf-none">{{ $t('القالب بيقول الذبيحة بتطلع إيه ونسبة كل قطعية، عشان التشفية تتكتب أسرع.') }}</p>
        <ul class="tr-list">
          <li v-for="p in s?.plans || []" :key="p.id" class="tr-row">
            <span class="tr-main"><strong class="sm">{{ p.name }}</strong><span class="caption t-3">{{ p.lines.map((l: any) => `${l.name} ${fmtNum(l.pct)}٪`).join('، ') }}</span></span>
            <span class="tr-chip">{{ $t('تصافي متوقع {0}٪', [fmtNum(p.lines.reduce((a: number, l: any) => a + l.pct, 0))]) }}</span>
            <UiButton v-if="can('butcher.manage')" size="sm" variant="ghost" icon="edit" :aria-label="$t('تعديل {0}', [p.name])" @click="editPlan(p)" />
          </li>
        </ul>
      </div>
    </section>

    <section v-if="hasModule('modifiers')" class="panel">
      <div class="panel-head"><h2>{{ $t('خدمات التجهيز') }}</h2><UiButton v-if="can('butcher.manage')" size="sm" variant="outline" icon="plus" @click="editGroup(null)">{{ $t('خدمة جديدة') }}</UiButton></div>
      <div class="panel-body flush">
        <p class="caption t-2" style="margin:0;padding:10px 18px">{{ $t('سعر الخدمة بيتزوّد على سعر الكيلو: تنضيف السمك بـ 10 يعني الكيلو يزيد 10 جنيه.') }}</p>
        <ul class="tr-list">
          <li v-for="g in s?.groups || []" :key="g.id" class="tr-row">
            <span class="tr-main"><strong class="sm">{{ g.name }}</strong><span class="caption t-3">{{ g.options.map((o: any) => o.price_delta ? `${o.name} +${fmtNum(o.price_delta, 2)}` : o.name).join('، ') }}</span></span>
            <span class="caption t-2">{{ $t('على {0} صنف', [g.products]) }}</span>
            <UiButton v-if="can('butcher.manage')" size="sm" variant="ghost" icon="edit" :aria-label="$t('تعديل {0}', [g.name])" @click="editGroup(g)" />
          </li>
        </ul>
      </div>
    </section>

    <UiModal :open="!!plan" :title="plan?.id ? $t('تعديل القالب') : $t('قالب تشفية جديد')" size="lg" @close="plan = null">
      <div v-if="plan" class="stack">
        <div class="tr-grid2">
          <UiField :label="$t('الاسم')" required><UiInput v-model="plan.name" :placeholder="$t('عجل بلدي')" /></UiField>
          <UiField :label="$t('النوع')"><UiSelect v-model="plan.kind" :options="(s?.kinds || []).map((k: any) => ({ value: k.key, label: k.ar }))" /></UiField>
        </div>
        <div class="tr-scroll"><table class="tr-table">
          <thead><tr><th>{{ $t('القطعية') }}</th><th class="n">{{ $t('النسبة من الوزن ٪') }}</th><th></th></tr></thead>
          <tbody><tr v-for="(l, i) in plan.lines" :key="l.variant_id"><td>{{ l.name }}</td><td class="n"><UiInput v-model="l.pct" class="tr-input-num" inputmode="decimal" :aria-label="$t('نسبة {0}', [l.name])" /></td>
            <td class="n"><UiButton size="sm" variant="ghost" icon="close" :aria-label="$t('شيل {0}', [l.name])" @click="plan.lines.splice(i, 1)" /></td></tr></tbody>
        </table></div>
        <UiField :label="$t('ضيف قطعية')"><UiSelect v-model="planAdd" :options="planAddOptions" :placeholder="$t('اختار')" @update:model-value="addLine" /></UiField>
        <p class="caption t-2" style="margin:0">{{ $t('المجموع {0}٪، والباقي هالك متوقع.', [fmtNum(plan.lines.reduce((a: number, l: any) => a + Number(l.pct || 0), 0), 1)]) }}</p>
      </div>
      <template #footer><UiButton variant="primary" icon="check" :loading="busy === 'plan'" :disabled="!plan?.name?.trim() || !plan?.lines.length" @click="savePlan">{{ $t('احفظ') }}</UiButton></template>
    </UiModal>

    <UiModal :open="!!group" :title="group?.id ? $t('تعديل الخدمة') : $t('خدمة تجهيز جديدة')" @close="group = null">
      <div v-if="group" class="stack">
        <UiField :label="$t('الاسم')" required><UiInput v-model="group.name" :placeholder="$t('تنضيف السمك')" /></UiField>
        <div v-for="(o, i) in group.options" :key="i" class="row" style="gap:8px;align-items:flex-end">
          <UiField :label="i === 0 ? $t('الاختيار') : ''" class="grow"><UiInput v-model="o.name" :aria-label="$t('اسم الاختيار')" /></UiField>
          <UiField :label="i === 0 ? $t('يزيد على الكيلو') : ''"><UiInput v-model="o.price_delta" class="tr-input-num" inputmode="decimal" :aria-label="$t('يزيد على الكيلو')" /></UiField>
          <UiButton size="sm" variant="ghost" icon="close" :aria-label="$t('شيل الاختيار')" :disabled="group.options.length < 2" @click="group.options.splice(i, 1)" />
        </div>
        <div><UiButton size="sm" variant="outline" icon="plus" @click="group.options.push({ name: '', price_delta: '0', is_default: false })">{{ $t('اختيار تاني') }}</UiButton></div>
      </div>
      <template #footer><UiButton variant="primary" icon="check" :loading="busy === 'group'" :disabled="!group?.name?.trim() || group?.options.some((o: any) => !o.name.trim())" @click="saveGroup">{{ $t('احفظ') }}</UiButton></template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiButton, UiField, UiInput, UiModal, UiSelect, UiSkeleton, fmtNum, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, hasModule } from '../session';
import { t } from '../../i18n';
import '../nursery.css';
import '../trades.css';

/** The butcher's setup: the ready list of cuts, how each carcass is cut, and the prep services priced per kilo. */
const s = ref<any>(null); const busy = ref(''); const picked = ref<string[]>([]); const prices = ref<any[]>([]);
async function load() {
  try { const [a, p] = await Promise.all([api.get('/api/v1/butchery/setup'), api.get('/api/v1/butchery/prices')]); s.value = a; prices.value = p.items; }
  catch (e) { toast.error(errText(e)); }
}
async function runStarter() {
  busy.value = 'starter';
  try {
    const r = await api.post('/api/v1/butchery/starter', { kinds: picked.value });
    toast.success(t('اتضاف {0} صنف و{1} قالب و{2} خدمة', [r.products, r.plans, r.groups])); picked.value = []; await load();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
const plan = ref<any>(null); const planAdd = ref<string | null>(null);
const planAddOptions = computed(() => prices.value.filter((p) => !(plan.value?.lines || []).some((l: any) => l.variant_id === p.variant_id)).map((p) => ({ value: p.variant_id, label: p.name })));
function editPlan(p: any) { plan.value = p ? { id: p.id, name: p.name, kind: p.kind, lines: p.lines.map((l: any) => ({ ...l, pct: String(l.pct) })) } : { id: null, name: '', kind: 'beef', lines: [] }; }
function addLine(id: string | null) { const p = prices.value.find((x) => x.variant_id === id); if (p) plan.value.lines.push({ variant_id: p.variant_id, name: p.name, pct: '0' }); planAdd.value = null; }
async function savePlan() {
  busy.value = 'plan';
  const body = { name: plan.value.name.trim(), kind: plan.value.kind, lines: plan.value.lines.map((l: any) => ({ variant_id: l.variant_id, pct: Number(String(l.pct).replace(',', '.')) || 0 })) };
  try { if (plan.value.id) await api.put(`/api/v1/butchery/plans/${plan.value.id}`, body); else await api.post('/api/v1/butchery/plans', body); toast.success(t('اتحفظ')); plan.value = null; await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
const group = ref<any>(null);
function editGroup(g: any) { group.value = g ? { id: g.id, name: g.name, options: g.options.map((o: any) => ({ id: o.id, name: o.name, price_delta: String(o.price_delta), is_default: o.is_default })) } : { id: null, name: '', options: [{ name: '', price_delta: '0', is_default: true }] }; }
async function saveGroup() {
  busy.value = 'group';
  const body = { name: group.value.name.trim(), min_select: 0, max_select: Math.min(2, group.value.options.length), options: group.value.options.map((o: any) => ({ id: o.id || null, name: o.name.trim(), price_delta: Number(String(o.price_delta).replace(',', '.')) || 0, is_default: !!o.is_default })) };
  try { if (group.value.id) await api.put(`/api/v1/modifier-groups/${group.value.id}`, body); else await api.post('/api/v1/modifier-groups', body); toast.success(t('اتحفظ')); group.value = null; await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
onMounted(load);
</script>
<style>
.bs-kind{cursor:pointer}
.bs-check{inline-size:20px;block-size:20px;accent-color:var(--brand)}
</style>
