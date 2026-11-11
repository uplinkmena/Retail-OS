<template>
  <div class="stack lg">
    <PageHeader :title="$t('بيانات الأدوية')" :description="$t('المادة الفعالة والتركيز والشكل لكل دوا: بيها الكاشير بيلاقي الدوا بالمادة، وبيعرض البديل لما يخلص.')" :crumbs="[{ label: $t('الصيدلية'), to: '/' }]">
      <template #actions>
        <UiButton v-if="can('pharmacy.manage')" variant="outline" icon="upload" @click="importOpen = true">{{ $t('نزّلها من شيت') }}</UiButton>
      </template>
    </PageHeader>

    <div class="row" style="gap:12px;flex-wrap:wrap;align-items:center">
      <UiTabs v-model="tab" :tabs="tabs" />
      <UiInput v-model="q" icon="search" class="grow" style="min-width:220px" :placeholder="$t('دوّر بالاسم أو المادة أو الشركة')" @update:model-value="reload" />
    </div>

    <section class="panel">
      <div class="panel-body flush">
        <UiSkeleton v-if="!list" :lines="8" />
        <UiEmpty v-else-if="!list.length" icon="pill" :title="tab === 'missing' ? $t('كل الأدوية ليها مادة فعالة') : $t('مفيش أدوية بالشكل ده')" :text="tab === 'missing' ? $t('البدائل والبحث بالمادة شغالين على كل الأصناف.') : $t('جرّب كلمة تانية، أو ضيف الأصناف من «الأصناف».')" />
        <div v-else class="tr-scroll">
          <table class="tr-table pd-table">
            <thead><tr><th>{{ $t('الدوا') }}</th><th>{{ $t('المادة الفعالة') }}</th><th>{{ $t('التركيز') }}</th><th>{{ $t('الشكل') }}</th><th></th><th class="n">{{ $t('السعر') }}</th><th class="n">{{ $t('المتاح') }}</th><th></th></tr></thead>
            <tbody>
              <tr v-for="i in list" :key="i.product_id">
                <td><strong class="sm">{{ i.name }}</strong><span v-if="i.company" class="caption t-3 pd-co">{{ i.company }}</span></td>
                <td :class="{ 't-3': !i.ingredient }">{{ i.ingredient || $t('مش متسجلة') }}</td>
                <td>{{ i.strength || '' }}</td>
                <td>{{ i.form || '' }}</td>
                <td><span v-if="i.controlled" class="tr-chip bad">{{ $t('مراقب') }}</span><span v-else-if="i.rx" class="tr-chip warn">{{ $t('بروشتة') }}</span><span v-if="i.shelf" class="tr-chip">{{ i.shelf }}</span></td>
                <td class="n">{{ fmtMoney(i.price, cur) }}</td>
                <td class="n" :class="i.available > 0 ? '' : 't-bad'">{{ fmtNum(i.available, 3) }}</td>
                <td class="n"><UiButton v-if="can('pharmacy.manage')" size="sm" variant="ghost" icon="edit" :aria-label="$t('عدّل {0}', [i.name])" @click="edit(i)">{{ $t('عدّل') }}</UiButton></td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </section>

    <!-- one medicine's data -->
    <UiDrawer :open="!!cur_" :title="cur_?.name || ''" :subtitle="$t('بيانات الدوا')" width="480px" @close="cur_ = null">
      <form v-if="cur_" class="stack" @submit.prevent="save">
        <UiField :label="$t('المادة الفعالة')" :hint="$t('لو أكتر من مادة افصل بينهم بعلامة +، زي: Paracetamol + Caffeine')"><UiInput v-model="f.ingredient" dir="auto" /></UiField>
        <div class="tr-grid2">
          <UiField :label="$t('التركيز')"><UiInput v-model="f.strength" :placeholder="$t('500 مجم')" /></UiField>
          <UiField :label="$t('الشكل')"><UiSelect v-model="f.form" :options="[{ value: '', label: $t('مش محدد') }, ...FORMS().map((x) => ({ value: x, label: x }))]" /></UiField>
        </div>
        <UiField :label="$t('الشركة')"><UiInput v-model="f.company" /></UiField>
        <UiField :label="$t('مكانه في الصيدلية')"><UiInput v-model="f.shelf" :placeholder="$t('درج 4، أو رف التلاجة')" /></UiField>
        <UiSwitch v-model="f.rx" :label="$t('بيتصرف بروشتة')" :hint="$t('الكاشير بيفكّر بالروشتة لما يتضاف.')" />
        <UiSwitch v-model="f.controlled" :label="$t('من الأدوية المراقبة')" :hint="$t('بعد البيع بيستنى يتسجل في دفتر المراقب باسم المريض.')" />
        <div class="row" style="justify-content:flex-end;gap:8px"><UiButton variant="ghost" @click="cur_ = null">{{ $t('إلغاء') }}</UiButton><UiButton type="submit" variant="primary" icon="check" :loading="busy">{{ $t('احفظ') }}</UiButton></div>
      </form>
    </UiDrawer>

    <!-- a sheet -->
    <UiDrawer :open="importOpen" :title="$t('نزّل بيانات الأدوية من شيت')" :subtitle="$t('الصق من إكسل، أو اختار ملف CSV')" width="680px" @close="closeImport">
      <div class="stack">
        <p class="sm t-2">{{ $t('أول سطر فيه أسماء الأعمدة: الاسم، المادة الفعالة، التركيز، الشكل، الشركة، روشتة، مراقب، السعر، الباركود، المكان. الاسم بس هو اللازم.') }}</p>
        <UiTextarea v-model="sheet" :rows="8" dir="auto" :placeholder="$t('انسخ الخلايا من إكسل والصقها هنا')" @update:model-value="parse" />
        <div class="row" style="gap:8px;flex-wrap:wrap">
          <label class="ui-btn secondary"><UiIcon name="upload" :size="16" />{{ $t('اختار ملف CSV') }}<input type="file" accept=".csv,.tsv,.txt,text/csv" class="sr-only" @change="pickFile" /></label>
          <UiButton variant="ghost" icon="download" @click="template">{{ $t('نموذج جاهز') }}</UiButton>
        </div>
        <UiAlert v-if="parsed && parsed.missingName" tone="warning">{{ $t('مش لاقي عمود «الاسم» في أول سطر.') }}</UiAlert>
        <template v-else-if="parsed">
          <div class="tr-sum"><span>{{ $t('سطور') }} <b>{{ parsed.rows.length }}</b></span><span>{{ $t('الأعمدة') }} <b>{{ parsed.columns.map(colName).join('، ') }}</b></span></div>
          <UiSwitch v-model="createNew" :label="$t('ضيف الأدوية اللي مش موجودة كأصناف جديدة')" :hint="$t('بالعلبة وبالسعر اللي في الشيت. اللي من غير سعر بيتساب.')" />
          <UiButton variant="primary" icon="check" :loading="busy" :disabled="!parsed.rows.length" @click="runImport">{{ $t('نزّل {0} دوا', [parsed.rows.length]) }}</UiButton>
        </template>
        <div v-if="result" class="stack" style="gap:8px">
          <UiAlert tone="success">{{ $t('اتحدّث {0}، واتضاف {1} جديد.', [result.updated, result.created]) }}</UiAlert>
          <template v-if="result.skipped.length">
            <strong class="sm">{{ $t('اتساب {0}', [result.skipped.length]) }}</strong>
            <ul class="tr-list pd-skip"><li v-for="s in result.skipped.slice(0, 50)" :key="s.row" class="tr-row"><span class="caption t-3">{{ $t('سطر {0}', [s.row + 1]) }}</span><span class="grow sm">{{ s.name || '—' }}</span><span class="caption t-bad">{{ s.why }}</span></li></ul>
          </template>
        </div>
      </div>
    </UiDrawer>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiAlert, UiButton, UiDrawer, UiEmpty, UiField, UiIcon, UiInput, UiSelect, UiSkeleton, UiSwitch, UiTabs, UiTextarea, fmtMoney, fmtNum, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { FORMS, sheetRows } from '../pharmacy';
import '../nursery.css';
import '../trades.css';

/** Every medicine with its active ingredient, strength and form; one at a time in a drawer, or a whole sheet pasted from Excel. */
const route = useRoute();
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const tab = ref(route.query.missing ? 'missing' : 'all'); const q = ref(''); const list = ref<any[] | null>(null); const counts = ref<any>(null);
const tabs = computed(() => [
  { key: 'all', label: t('الكل'), count: counts.value?.all },
  { key: 'missing', label: t('من غير مادة فعالة'), count: counts.value ? counts.value.all - counts.value.with_data : undefined },
  { key: 'rx', label: t('بروشتة'), count: counts.value?.rx },
  { key: 'controlled', label: t('مراقب'), count: counts.value?.controlled },
]);
let rt: any = null;
function reload() { clearTimeout(rt); rt = setTimeout(load, 220); }
async function load() {
  try {
    const r = await api.get('/api/v1/pharmacy/drugs' + qs({ q: q.value.trim() || undefined, missing: tab.value === 'missing' ? 1 : undefined, flag: tab.value === 'rx' || tab.value === 'controlled' ? tab.value : undefined }));
    list.value = r.items; counts.value = r.counts;
  } catch (e) { toast.error(errText(e)); list.value = list.value || []; }
}
watch(tab, () => { list.value = null; load(); });

const cur_ = ref<any>(null); const busy = ref(false);
const f = reactive<any>({ ingredient: '', strength: '', form: '', company: '', shelf: '', rx: false, controlled: false });
function edit(i: any) { cur_.value = i; Object.assign(f, { ingredient: i.ingredient || '', strength: i.strength || '', form: i.form || '', company: i.company || '', shelf: i.shelf || '', rx: !!i.rx, controlled: !!i.controlled }); }
async function save() {
  busy.value = true;
  try {
    await api.put(`/api/v1/pharmacy/drugs/${cur_.value.product_id}`, { ingredient: f.ingredient.trim() || null, strength: f.strength.trim() || null, form: f.form || null, company: f.company.trim() || null, shelf: f.shelf.trim() || null, rx: f.rx || f.controlled, controlled: f.controlled });
    toast.success(t('بيانات «{0}» اتحفظت', [cur_.value.name])); cur_.value = null; load();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}

const importOpen = ref(false); const sheet = ref(''); const parsed = ref<any>(null); const createNew = ref(false); const result = ref<any>(null);
const COLS: Record<string, string> = { name: 'الاسم', barcode: 'الباركود', ingredient: 'المادة الفعالة', strength: 'التركيز', form: 'الشكل', company: 'الشركة', rx: 'روشتة', controlled: 'مراقب', price: 'السعر', shelf: 'المكان' };
const colName = (k: string) => t(COLS[k] || k);
function parse() { result.value = null; parsed.value = sheet.value.trim() ? sheetRows(sheet.value) : null; }
async function pickFile(e: Event) { const file = (e.target as HTMLInputElement).files?.[0]; if (!file) return; sheet.value = await file.text(); parse(); (e.target as HTMLInputElement).value = ''; }
function template() {
  const csv = '﻿' + ['الاسم,المادة الفعالة,التركيز,الشكل,الشركة,روشتة,مراقب,السعر,الباركود,المكان', 'سيتال 500 مجم 20 قرص,Paracetamol,500 مجم,أقراص,,لا,لا,30,,درج 4', 'أوجمنتين 1 جم,Amoxicillin + Clavulanic acid,1 جم,أقراص,,نعم,لا,180,,'].join('\n');
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = 'pharmacy-drugs.csv'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
async function runImport() {
  if (!parsed.value?.rows.length) return;
  busy.value = true;
  try { result.value = await api.post('/api/v1/pharmacy/drugs/import', { create: createNew.value, rows: parsed.value.rows }); toast.success(t('البيانات نزلت')); load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
function closeImport() { importOpen.value = false; sheet.value = ''; parsed.value = null; result.value = null; }
onMounted(load);
</script>
<style>
.pd-table td{vertical-align:top}
.pd-co{display:block}
.pd-skip{max-height:240px;overflow:auto;border:1px solid var(--line);border-radius:var(--r-2)}
</style>
