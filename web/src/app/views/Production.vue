<template>
  <div class="stack lg">
    <PageHeader :title="$t('الإنتاج اليومي')" :description="$t('اللي بيتباع عادةً في يوم زي النهارده + الطلبيات، ناقص اللي على الرف = المقترح. سجّل اللي اتعمل، والخامات بتتخصم والصواني بتدخل بتكلفتها وصلاحيتها.')">
      <template #actions>
        <UiSelect v-if="d && d.branches.length > 1" v-model="branchId" :options="d.branches.map((b: any) => ({ value: b.id, label: b.name }))" />
        <UiButton icon="refresh" :loading="loading" :aria-label="$t('تحديث')" @click="load" />
      </template>
    </PageHeader>

    <UiSkeleton v-if="loading && !d" :lines="6" />
    <UiError v-else-if="error" @retry="load" />
    <template v-else-if="d">
      <section class="panel">
        <div class="panel-head">
          <h2>{{ $t('خطة النهارده') }}</h2>
          <UiButton v-if="can('production.manage') && d.plan.length" size="sm" variant="ghost" @click="fillSuggested">{{ $t('املا بالمقترح') }}</UiButton>
        </div>
        <div class="panel-body flush">
          <UiEmpty v-if="!d.plan.length" icon="box" :title="$t('مفيش أصناف بتتنتج')" :text="$t('أي صنف متابَع مخزونه وليه وصفة بيظهر هنا. اكتب الوصفة من صفحة الصنف (الوصفة لوحدة واحدة: صينية أو كيلو).')" />
          <table v-else class="pr-table">
            <thead><tr>
              <th>{{ $t('الصنف') }}</th><th class="num">{{ $t('على الرف') }}</th><th class="num">{{ $t('بيتباع عادةً') }}</th><th class="num">{{ $t('طلبيات') }}</th><th v-if="hasSupply" class="num">{{ $t('توريد') }}</th>
              <th class="num">{{ $t('اتعمل النهارده') }}</th><th class="num">{{ $t('المقترح') }}</th><th v-if="can('production.manage')">{{ $t('هنعمل') }}</th>
            </tr></thead>
            <tbody>
              <tr v-for="p in d.plan" :key="p.variant_id">
                <td><strong class="sm">{{ p.name }}</strong><span v-if="p.track_expiry && p.shelf_life_days == null" class="caption t-bad"> · {{ $t('حدّد عمره بالأيام') }}</span><span v-else-if="p.shelf_life_days != null" class="caption t-3"> · {{ $t('بيعيش {0} يوم', [p.shelf_life_days]) }}</span></td>
                <td class="num">{{ fmtNum(p.on_hand, 2) }} <span class="caption t-3">{{ p.unit }}</span></td>
                <td class="num">{{ fmtNum(p.usual, 1) }}</td>
                <td class="num" :class="{ 't-brand': p.ordered > 0 }">{{ fmtNum(p.ordered, 2) }}</td>
                <td v-if="hasSupply" class="num" :class="{ 't-brand': p.supply > 0 }">{{ fmtNum(p.supply || 0, 2) }}</td>
                <td class="num">{{ fmtNum(p.made_today, 2) }}</td>
                <td class="num"><UiBadge :tone="p.suggest > 0 ? 'primary' : 'neutral'">{{ fmtNum(p.suggest, 2) }}</UiBadge></td>
                <td v-if="can('production.manage')"><UiInput v-model="make[p.variant_id]" class="pr-qty" dir="ltr" inputmode="decimal" :aria-label="$t('هنعمل كام')" placeholder="0" /></td>
              </tr>
            </tbody>
          </table>
        </div>
        <div v-if="can('production.manage') && d.plan.length" class="panel-foot row between">
          <span class="caption t-3">{{ $t('{0} صنف هيتسجّل', [toMake.length]) }}</span>
          <UiButton variant="primary" icon="check" :loading="busy === 'make'" :disabled="!toMake.length" @click="record">{{ $t('سجّل الإنتاج') }}</UiButton>
        </div>
      </section>

      <section class="panel">
        <div class="panel-head"><h2>{{ $t('اتعمل النهارده') }}</h2><span class="caption t-3">{{ $t('تكلفة الخامات {0}', [fmtMoney(runsCost, currency)]) }}</span></div>
        <div class="panel-body flush">
          <UiEmpty v-if="!d.runs.length" :title="$t('لسه مااتسجّلش إنتاج النهارده')" />
          <div v-for="r in d.runs" :key="r.id" class="pr-run" :class="r.status">
            <span class="mono ltr caption t-3">{{ r.code }}</span>
            <span class="grow sm"><strong class="num">{{ fmtNum(r.qty, 2) }}×</strong> {{ r.name }}<span v-if="r.expires_on" class="caption t-3"> · {{ $t('ينتهي {0}', [fmtDate(r.expires_on)]) }}</span></span>
            <span class="num sm">{{ $t('{0} للوحدة', [fmtMoney(r.unit_cost, currency)]) }}</span>
            <span class="caption t-3">{{ r.produced_label }} · {{ fmtTime(r.produced_at) }}</span>
            <UiBadge v-if="r.status === 'void'" tone="neutral">{{ $t('اتلغى') }}</UiBadge>
            <UiButton v-else-if="can('production.manage')" size="sm" variant="ghost" icon="close" :aria-label="$t('إلغاء')" @click="undo(r)" />
          </div>
        </div>
      </section>

      <section class="panel">
        <div class="panel-head"><h2>{{ $t('هالك آخر اليوم') }}</h2><span class="caption t-3">{{ $t('اللي صلاحيته بتخلص النهارده أو بكرة') }}</span></div>
        <div class="panel-body flush">
          <UiEmpty v-if="!d.leftovers.length" icon="check" :title="$t('مفيش حاجة هتبوظ')" />
          <label v-for="l in d.leftovers" :key="l.batch_id" class="pr-run">
            <input v-if="can('production.manage')" type="checkbox" :checked="!!waste[l.batch_id]" @change="toggleWaste(l)" />
            <span class="grow sm">{{ l.name }} · <span class="num">{{ fmtNum(l.qty, 2) }} {{ l.unit }}</span> <span class="caption t-3">· {{ $t('ينتهي {0}', [fmtDate(l.expires_on)]) }}</span></span>
            <UiInput v-if="waste[l.batch_id] !== undefined" v-model="waste[l.batch_id]" class="pr-qty" dir="ltr" inputmode="decimal" :aria-label="$t('الكمية')" @click.prevent />
            <span class="num sm t-bad">{{ fmtMoney(l.value, currency) }}</span>
          </label>
        </div>
        <div v-if="can('production.manage') && d.leftovers.length" class="panel-foot row between">
          <span class="sm">{{ $t('قيمة الهالك') }} <strong class="num t-bad">{{ fmtMoney(wasteValue, currency) }}</strong></span>
          <UiButton variant="danger" icon="trash" :loading="busy === 'waste'" :disabled="!wasteLines.length" @click="writeOff">{{ $t('سجّل الهالك') }}</UiButton>
        </div>
      </section>
    </template>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiBadge, UiButton, UiEmpty, UiError, UiInput, UiSelect, UiSkeleton, confirm, fmtDate, fmtMoney, fmtNum, fmtTime, prompt, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';

/** The morning at a sweets shop: what to make, recording what was made, and what is thrown away at night. */
const d = ref<any>(null); const loading = ref(true); const error = ref<any>(null); const busy = ref('');
/** a bakery's supply column shows only where there is supply */
const hasSupply = computed(() => (d.value?.plan || []).some((p: any) => p.supply > 0));
const branchId = ref('');
const make = reactive<Record<string, string>>({}); const waste = reactive<Record<string, string>>({});
const currency = computed(() => me.value?.tenant.currency || 'EGP');
const toMake = computed(() => (d.value?.plan || []).filter((p: any) => Number(make[p.variant_id]) > 0).map((p: any) => ({ variant_id: p.variant_id, qty: Number(make[p.variant_id]) })));
const runsCost = computed(() => (d.value?.runs || []).filter((r: any) => r.status === 'posted').reduce((n: number, r: any) => n + r.total_cost, 0));
const wasteLines = computed(() => (d.value?.leftovers || []).filter((l: any) => Number(waste[l.batch_id]) > 0));
const wasteValue = computed(() => wasteLines.value.reduce((n: number, l: any) => n + Number(waste[l.batch_id]) * (l.unit_cost || 0), 0));

async function load() {
  loading.value = true; error.value = null;
  try {
    d.value = await api.get(`/api/v1/production/plan${qs({ branch_id: branchId.value || undefined })}`);
    if (!branchId.value) branchId.value = d.value.branch_id;
    for (const k of Object.keys(waste)) delete waste[k];
  } catch (e) { error.value = e; } finally { loading.value = false; }
}
watch(branchId, (v, old) => { if (old) load(); });
function fillSuggested() { for (const p of d.value.plan) if (p.suggest > 0) make[p.variant_id] = String(p.suggest); }
async function record() {
  busy.value = 'make';
  try {
    const r = await api.post('/api/v1/production', { branch_id: branchId.value, items: toMake.value });
    toast.success(t('اتسجّل {0} — تكلفة الخامات {1}', [r.runs.map((x: any) => `${x.qty} ${x.name}`).join('، '), fmtMoney(r.runs.reduce((n: number, x: any) => n + x.total_cost, 0), currency.value)]));
    for (const k of Object.keys(make)) delete make[k];
    await load();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function undo(r: any) {
  const reason = await prompt({ title: t('إلغاء {0}', [r.code]), label: t('السبب — الخامات هترجع المخزن'), danger: true });
  if (!reason) return;
  try { await api.post(`/api/v1/production/${r.id}/void`, { reason }); await load(); } catch (e) { toast.error(errText(e)); }
}
function toggleWaste(l: any) { if (waste[l.batch_id] !== undefined) delete waste[l.batch_id]; else waste[l.batch_id] = String(l.qty); }
async function writeOff() {
  if (!(await confirm({ title: t('تسجّل الهالك؟'), message: t('{0} بقيمة {1} هيتشالوا من المخزن كتالف منتهي الصلاحية.', [wasteLines.value.length, fmtMoney(wasteValue.value, currency.value)]), danger: true }))) return;
  busy.value = 'waste';
  try {
    // several lots of one product are one line: the oldest go first
    const by = new Map<string, number>();
    for (const l of wasteLines.value) by.set(l.variant_id, (by.get(l.variant_id) || 0) + Number(waste[l.batch_id]));
    const r = await api.post('/api/v1/production/waste', { branch_id: branchId.value, items: [...by.entries()].map(([variant_id, qty]) => ({ variant_id, qty })) });
    toast.success(t('اتسجّل الهالك {0}', [r.adjustment.code])); await load();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
onMounted(load);
</script>
<style>
.pr-table{width:100%;border-collapse:collapse}
.pr-table th,.pr-table td{padding:10px 14px;border-bottom:1px solid var(--line);text-align:start;font-size:var(--fs-sm)}
.pr-table th{color:var(--ink-3);font-weight:500;font-size:var(--fs-caption)}
.pr-table th.num,.pr-table td.num{text-align:end}
.pr-qty{width:92px}
.pr-run{display:flex;align-items:center;gap:12px;padding:10px 16px;border-bottom:1px solid var(--line);flex-wrap:wrap}
.pr-run.void{opacity:.55}
.pr-run input[type=checkbox]{width:18px;height:18px;accent-color:var(--bad)}
@media (max-width:760px){.pr-table{display:block;overflow-x:auto}}
</style>
