<template>
  <div class="stack lg">
    <PageHeader :title="$t('التصنيفات والماركات والوحدات')" :description="$t('ترتيب الأصناف في مجموعات بيسهّل البحث في الكاشير وتطبيق العميل.')">
      <template #actions><UiButton variant="ghost" icon="arrow-right" to="/products">{{ $t('الأصناف') }}</UiButton><UiButton v-if="canEdit" variant="primary" icon="plus" @click="openNew">{{ ADD[tab] }}</UiButton></template>
    </PageHeader>
    <UiTabs v-model="tab" :tabs="tabs" />
    <UiError v-if="error" @retry="load" />
    <UiSkeleton v-else-if="!meta" :lines="6" />
    <section v-else class="panel settle" :key="tab">
      <div v-if="tab === 'categories'" class="panel-body flush">
        <UiEmpty v-if="!meta.categories.length" icon="layers" :title="$t('مفيش تصنيفات')" />
        <template v-for="c in roots" :key="c.id">
          <div class="p-row"><UiIcon name="layers" :size="16" /><span class="grow"><strong>{{ c.name }}</strong> <span v-if="c.name_en" class="caption t-3">{{ c.name_en }}</span></span><span class="caption t-3 num">{{ $t('{0} صنف', [c.products]) }}</span><UiStatus v-if="c.status !== 'active'" status="inactive" /><button v-if="canEdit" class="link-btn caption" type="button" @click="openEdit(c)">{{ $t('تعديل') }}</button></div>
          <div v-for="s in children(c.id)" :key="s.id" class="p-row sub"><span class="grow">{{ s.name }}</span><span class="caption t-3 num">{{ $t('{0} صنف', [s.products]) }}</span><button v-if="canEdit" class="link-btn caption" type="button" @click="openEdit(s)">{{ $t('تعديل') }}</button></div>
        </template>
      </div>
      <div v-else-if="tab === 'brands'" class="panel-body flush">
        <UiEmpty v-if="!meta.brands.length" icon="tag" :title="$t('مفيش ماركات')" :text="$t('الماركات اختيارية، مفيدة للملابس والإلكترونيات.')" />
        <div v-for="b in meta.brands" :key="b.id" class="p-row"><UiIcon name="tag" :size="16" /><span class="grow"><strong>{{ b.name }}</strong> <span v-if="b.name_en" class="caption t-3">{{ b.name_en }}</span></span><span class="caption t-3 num">{{ $t('{0} صنف', [b.products]) }}</span><button v-if="canEdit" class="link-btn caption" type="button" @click="openEdit(b)">{{ $t('تعديل') }}</button></div>
      </div>
      <div v-else-if="tab === 'units'" class="panel-body flush">
        <div v-for="u in meta.units" :key="u.id" class="p-row"><span class="grow"><strong>{{ u.name }}</strong> <span class="caption t-3">{{ u.symbol }}</span></span><UiBadge>{{ KIND[u.kind] }}</UiBadge><span class="caption t-3">{{ u.allows_decimal ? $t('تقبل كسور') : $t('عدد صحيح') }}</span><UiStatus v-if="u.status !== 'active'" status="inactive" /><button v-if="canEdit" class="link-btn caption" type="button" @click="openEdit(u)">{{ $t('تعديل') }}</button></div>
      </div>
      <div v-else class="panel-body flush">
        <div v-for="r in meta.tax_rates" :key="r.id" class="p-row"><span class="grow"><strong>{{ r.name }}</strong></span><span class="num">{{ Number(r.rate) }}%</span><UiBadge v-if="r.is_default" tone="primary">{{ $t('الافتراضي') }}</UiBadge><button v-if="can('settings.manage')" class="link-btn caption" type="button" @click="openEdit(r)">{{ $t('تعديل') }}</button></div>
        <p class="caption t-3" style="padding:12px 18px">{{ $t('تشغيل الضريبة نفسها من الإعدادات ← الضريبة.') }}</p>
      </div>
    </section>

    <UiModal :open="open" :title="editing ? $t('تعديل') : ADD[tab]" @close="open = false">
      <div class="stack">
        <UiField :label="$t('الاسم')" required v-slot="x"><UiInput :id="x.id" v-model="f.name" /></UiField>
        <UiField v-if="tab !== 'taxes'" :label="$t('الاسم بالإنجليزي')" v-slot="x"><UiInput :id="x.id" v-model="f.name_en" dir="ltr" /></UiField>
        <UiField v-if="tab === 'categories'" :label="$t('تابع لـ')" v-slot="x"><UiSelect :id="x.id" v-model="f.parent_id" :options="[{ value: '', label: $t('تصنيف رئيسي') }, ...roots.filter((c: any) => c.id !== editing?.id).map((c: any) => ({ value: c.id, label: c.name }))]" /></UiField>
        <template v-if="tab === 'units'">
          <div class="form-grid">
            <UiField v-if="!editing" :label="$t('الكود (إنجليزي)')" v-slot="x"><UiInput :id="x.id" v-model="f.code" mono /></UiField>
            <UiField :label="$t('الرمز على الإيصال')" v-slot="x"><UiInput :id="x.id" v-model="f.symbol" /></UiField>
            <UiField v-if="!editing" :label="$t('النوع')" v-slot="x"><UiSelect :id="x.id" v-model="f.kind" :options="Object.entries(KIND).map(([value, label]) => ({ value, label }))" /></UiField>
          </div>
          <UiSwitch v-if="!editing" v-model="f.allows_decimal" :label="$t('تقبل كسور (مثل 0.450 كجم)')" />
        </template>
        <template v-if="tab === 'taxes'">
          <UiField :label="$t('النسبة %')" v-slot="x"><UiInput :id="x.id" v-model="f.rate" mono inputmode="decimal" /></UiField>
          <UiSwitch v-model="f.is_default" :label="$t('النسبة الافتراضية للأصناف الجديدة')" />
        </template>
        <UiSwitch v-if="editing && tab !== 'taxes'" v-model="f.active" :label="$t('مفعّل')" />
        <UiAlert v-if="err" tone="danger">{{ err }}</UiAlert>
      </div>
      <template #footer>
        <UiButton variant="primary" :loading="busy" :disabled="!f.name" @click="save">{{ $t('حفظ') }}</UiButton>
        <UiButton variant="ghost" @click="open = false">{{ $t('إلغاء') }}</UiButton>
        <div class="grow"></div>
        <UiButton v-if="editing && (tab === 'categories' || tab === 'brands')" variant="danger" icon="trash" @click="remove">{{ $t('حذف') }}</UiButton>
      </template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiButton, UiTabs, UiIcon, UiBadge, UiStatus, UiEmpty, UiError, UiSkeleton, UiModal, UiField, UiInput, UiSelect, UiSwitch, UiAlert, toast, confirm } from '../../ui';
import { api, errText } from '../../api';
import { can } from '../session';
import { t } from '../../i18n';
const route = useRoute(); const router = useRouter();
const tabs = computed(() => [{ key: 'categories', label: t('التصنيفات'), count: meta.value?.categories.length }, { key: 'brands', label: t('الماركات'), count: meta.value?.brands.length }, { key: 'units', label: t('الوحدات'), count: meta.value?.units.length }, { key: 'taxes', label: t('الضرائب'), count: meta.value?.tax_rates.length }]);
const tab = ref((route.query.tab as string) || 'categories');
watch(tab, (v) => router.replace({ query: { tab: v } }));
const ADD: Record<string, string> = { categories: t('تصنيف جديد'), brands: t('ماركة جديدة'), units: t('وحدة جديدة'), taxes: t('نسبة ضريبة') };
const KIND: Record<string, string> = { count: t('عدد'), weight: t('وزن'), volume: t('حجم'), length: t('طول'), time: t('وقت'), service: t('خدمة') };
const canEdit = computed(() => (tab.value === 'taxes' ? can('settings.manage') : can('product.manage')));
const meta = ref<any>(null); const error = ref<any>(null);
const roots = computed(() => (meta.value?.categories || []).filter((c: any) => !c.parent_id));
const children = (id: string) => meta.value.categories.filter((c: any) => c.parent_id === id);
async function load() { error.value = null; try { meta.value = await api.get('/api/v1/catalog/meta'); } catch (e) { error.value = e; } }
const open = ref(false); const editing = ref<any>(null); const busy = ref(false); const err = ref('');
const f = reactive<any>({});
function openNew() { editing.value = null; err.value = ''; Object.assign(f, { name: '', name_en: '', parent_id: '', code: '', symbol: '', kind: 'count', allows_decimal: false, rate: 14, is_default: false, active: true }); open.value = true; }
function openEdit(x: any) { editing.value = x; err.value = ''; Object.assign(f, { name: x.name, name_en: x.name_en || '', parent_id: x.parent_id || '', code: x.code, symbol: x.symbol || '', kind: x.kind, allows_decimal: x.allows_decimal, rate: Number(x.rate), is_default: x.is_default, active: x.status !== 'inactive' }); open.value = true; }
const PATH: Record<string, string> = { categories: 'categories', brands: 'brands', units: 'units', taxes: 'tax-rates' };
async function save() {
  busy.value = true; err.value = '';
  const status = f.active ? 'active' : 'inactive';
  const body: any = tab.value === 'categories' ? { name: f.name, name_en: f.name_en || null, parent_id: f.parent_id || null, status }
    : tab.value === 'brands' ? { name: f.name, name_en: f.name_en || null, status }
    : tab.value === 'units' ? (editing.value ? { name: f.name, name_en: f.name_en || null, symbol: f.symbol || null, status } : { code: f.code, name: f.name, name_en: f.name_en || null, symbol: f.symbol || null, kind: f.kind, allows_decimal: f.allows_decimal, status })
    : { name: f.name, rate: Number(f.rate), is_default: f.is_default, status: 'active' };
  try {
    if (editing.value) await api.put(`/api/v1/${PATH[tab.value]}/${editing.value.id}`, body); else await api.post(`/api/v1/${PATH[tab.value]}`, body);
    toast.success(t('تم الحفظ')); open.value = false; load();
  } catch (e) { err.value = errText(e); } finally { busy.value = false; }
}
async function remove() {
  if (!(await confirm({ title: t('حذف «{0}»؟', [editing.value.name]), confirmLabel: t('حذف'), danger: true }))) return;
  try { await api.del(`/api/v1/${PATH[tab.value]}/${editing.value.id}`); open.value = false; load(); } catch (e) { toast.error(errText(e)); }
}
onMounted(load);
</script>
<style>
.p-row.sub{padding-inline-start:46px;background:var(--tile-2)}
</style>
