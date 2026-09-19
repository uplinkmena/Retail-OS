<template>
  <div class="stack lg">
    <PageHeader :title="$t('خصائص النظام')" :description="$t('نفس النظام لكل الأنشطة: اختار الخصائص اللي محتاجها محلك ووقّف الباقي، من غير أي تعديل برمجي.')">
      <template #actions>
        <UiButton v-if="can('modules.manage')" icon="sliders" @click="tplOpen = true">{{ $t('تغيير نوع النشاط') }}</UiButton>
        <UiButton v-if="can('modules.manage')" variant="primary" icon="check" :loading="reviewing" @click="markReviewed">{{ $t('تمام، راجعتها') }}</UiButton>
      </template>
    </PageHeader>
    <div class="mod-legend caption t-2">
      <span class="hstack"><UiBadge tone="success" dot>{{ $t('شغالة الآن') }}</UiBadge></span>
      <span class="hstack"><UiBadge dot>{{ $t('قيد البناء') }}</UiBadge>{{ $t('مفعّلة لمتجرك وهتشتغل أول ما مرحلتها تنزل') }}</span>
    </div>
    <UiTabs v-model="show" :tabs="filterTabs" />
    <UiError v-if="error" @retry="load" />
    <UiSkeleton v-if="loading" :lines="8" />
    <div class="mod-groups">
    <section v-for="g in groups" :key="g.key" class="panel settle">
      <div class="panel-head"><h2>{{ L(g) }}</h2><span class="caption t-3 num">{{ $t('{0} من {1} مفعّلة', [g.modules.filter((m: any) => m.enabled).length, g.modules.length]) }}</span></div>
      <div class="mod-list">
        <div v-for="m in g.shown" :key="m.key" class="mod" :class="{ on: m.enabled }">
          <div class="grow stack" style="gap:4px">
            <div class="hstack" style="flex-wrap:wrap">
              <strong>{{ L(m) }}</strong>
              <UiBadge v-if="m.core" tone="primary">{{ $t('أساسية') }}</UiBadge>
              <UiBadge v-if="m.available" tone="success" dot>{{ $t('شغالة الآن') }}</UiBadge>
              <UiBadge v-else dot>{{ $t('قيد البناء · M{0}', [m.since]) }}</UiBadge>
              <UiBadge v-if="m.in_template && !m.enabled" tone="warning">{{ $t('مقترحة لنشاطك') }}</UiBadge>
            </div>
            <p v-if="locale === 'ar'" class="sm t-2">{{ m.desc }}</p>
            <p v-if="m.requires.length" class="caption t-3">{{ $t('تحتاج: {0}', [m.requires.map(nameOf).join('، ')]) }}</p>
          </div>
          <UiSwitch :model-value="m.enabled" :label="m.enabled ? $t('مفعّلة') : $t('موقوفة')" :disabled="!can('modules.manage') || m.core || pending === m.key" @update:model-value="(v: boolean) => toggle(m, v)" />
        </div>
      </div>
    </section>
    </div>
    <UiEmpty v-if="data && !groups.length" icon="modules" :title="$t('مفيش خصائص في القسم ده')" />

    <UiDrawer :open="tplOpen" :title="$t('تغيير نوع النشاط')" :subtitle="$t('بيعيد ضبط الخصائص حسب النشاط الجديد. البيانات مش بتتمسح أبدًا.')" width="760px" @close="tplOpen = false">
      <div class="stack">
        <div class="grid auto-3">
          <button v-for="tp in templates" :key="tp.code" type="button" class="pick" :class="{ on: chosen === tp.code }" @click="chosen = tp.code">
            <span class="row between"><span class="tpl-ico"><UiIcon :name="tp.icon" :size="18" /></span><UiBadge v-if="tp.current" tone="primary">{{ $t('الحالي') }}</UiBadge></span>
            <strong>{{ L(tp) }}</strong>
            <span v-if="locale === 'ar'" class="caption t-2">{{ tp.desc }}</span>
            <span class="caption t-3">{{ $t('{0} خاصية · شكل «{1}»', [tp.modules.length, LOOK_NAMES[tp.look]]) }}</span>
          </button>
        </div>
        <UiSwitch v-model="applyLook" :label="$t('طبّق الشكل الافتراضي للنشاط كمان')" :hint="$t('لو مش مفعّلة، شكل متجرك ولونه يفضلوا زي ما هم')" />
      </div>
      <template #footer>
        <UiButton variant="primary" :loading="busy" :disabled="!chosen" @click="applyTemplate">{{ $t('تطبيق') }}</UiButton>
        <UiButton variant="ghost" @click="tplOpen = false">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiDrawer>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiButton, UiBadge, UiSwitch, UiIcon, UiDrawer, UiSkeleton, UiError, UiTabs, UiEmpty, toast, confirm } from '../../ui';
import { api, errText } from '../../api';
import { can, loadMe } from '../session';
import { LOOK_NAMES } from '../labels';
import { t, L, locale } from '../../i18n';

const data = ref<any>(null); const loading = ref(true); const error = ref<any>(null); const pending = ref(''); const reviewing = ref(false);
const show = ref('all');
const allMods = computed<any[]>(() => (data.value?.groups || []).flatMap((g: any) => g.modules));
const filterTabs = computed(() => [
  { key: 'all', label: t('الكل'), count: allMods.value.length },
  { key: 'on', label: t('المفعّلة'), count: allMods.value.filter((m) => m.enabled).length },
  { key: 'ready', label: t('شغالة الآن'), count: allMods.value.filter((m) => m.available).length },
  { key: 'off', label: t('الموقوفة'), count: allMods.value.filter((m) => !m.enabled).length },
]);
const keep = (m: any) => show.value === 'all' || (show.value === 'on' && m.enabled) || (show.value === 'off' && !m.enabled) || (show.value === 'ready' && m.available);
const groups = computed(() => (data.value?.groups || []).map((g: any) => ({ ...g, shown: g.modules.filter(keep) })).filter((g: any) => g.shown.length));
const nameOf = (k: string) => L(data.value?.groups.flatMap((g: any) => g.modules).find((m: any) => m.key === k)) || k;
async function load() { error.value = null; try { data.value = await api.get('/api/v1/modules'); } catch (e) { error.value = e; } finally { loading.value = false; } }
async function toggle(m: any, enabled: boolean, cascade = false) {
  pending.value = m.key;
  try {
    const r = await api.put(`/api/v1/modules/${m.key}`, { enabled, cascade });
    data.value = r;
    const extra = r.changed.filter((k: string) => k !== m.key);
    toast.success(enabled ? (extra.length ? t('تم تفعيل «{0}» ومعاها: {1}', [L(m), extra.map(nameOf).join('، ')]) : t('تم تفعيل «{0}»', [L(m)])) : (extra.length ? t('تم إيقاف «{0}» ومعاها: {1}', [L(m), extra.map(nameOf).join('، ')]) : t('تم إيقاف «{0}»', [L(m)])));
    loadMe();
  } catch (e: any) {
    if (e.code === 'has_dependents') {
      const deps = (e.body?.details?.dependents || []).map(nameOf).join('، ');
      if (await confirm({ title: t('إيقاف «{0}»؟', [L(m)]), message: t('الخصائص دي بتعتمد عليها وهتتوقف معاها: {0}', [deps]), confirmLabel: t('إيقاف الكل'), danger: true })) return toggle(m, false, true);
    } else toast.error(errText(e));
  } finally { pending.value = ''; }
}
async function markReviewed() { reviewing.value = true; try { await api.post('/api/v1/modules/reviewed'); toast.success(t('تمام، اتسجل إنك راجعت الخصائص')); } catch (e) { toast.error(errText(e)); } finally { reviewing.value = false; } }

const tplOpen = ref(false); const templates = ref<any[]>([]); const chosen = ref(''); const applyLook = ref(false); const busy = ref(false);
watch(tplOpen, async (v) => { if (v && !templates.value.length) { templates.value = await api.get('/api/v1/templates'); chosen.value = templates.value.find((x) => x.current)?.code || ''; } });
async function applyTemplate() {
  const tp = templates.value.find((x) => x.code === chosen.value);
  if (!(await confirm({ title: t('تحويل النشاط إلى «{0}»؟', [L(tp)]), message: t('الخصائص هتتظبط على النشاط الجديد وهتتضاف أدواره الناقصة. مفيش بيانات بتتمسح، وتقدر تعدّل أي خاصية بعدها.'), confirmLabel: t('تطبيق') }))) return;
  busy.value = true;
  try { await api.post('/api/v1/templates/apply', { code: chosen.value, apply_look: applyLook.value }); toast.success(t('تم تغيير نوع النشاط')); tplOpen.value = false; templates.value = []; await Promise.all([load(), loadMe()]); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
onMounted(load);
</script>
<style>
.mod-legend{display:flex;gap:18px;flex-wrap:wrap;align-items:center}
.mod-groups{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,520px),1fr));gap:16px;align-items:start}
.mod-list{display:flex;flex-direction:column}
.mod{display:flex;align-items:flex-start;gap:16px;padding:14px 18px;border-bottom:1px solid var(--line)}
.mod:last-child{border-bottom:0}
.mod .ui-switch{flex:none;min-width:104px}
@media (max-width:640px){.mod{flex-direction:column}}
</style>
