<template>
  <div class="stack lg">
    <PageHeader :title="$t('الفروع والمخازن')" :description="$t('كل فرع ليه مخزن أساسي بيبيع منه. العنوان والتليفون بيظهروا للعميل وقت الاستلام.')">
      <template #actions>
        <UiButton v-if="can('branch.manage') && hasModule('warehouses')" icon="plus" @click="openWh(null)">{{ $t('مخزن') }}</UiButton>
        <UiButton v-if="can('branch.manage')" variant="primary" icon="plus" :disabled="!data?.multi_branch && data?.branches.length >= 1" :title="!data?.multi_branch ? $t('فعّل «الفروع المتعددة» من خصائص النظام') : ''" @click="openBranch(null)">{{ $t('فرع جديد') }}</UiButton>
      </template>
    </PageHeader>
    <UiAlert v-if="data && !data.multi_branch" tone="info">{{ $t('متجرك على فرع واحد. لو عندك أكثر من فرع فعّل خاصية «الفروع المتعددة» من') }} <router-link to="/modules">{{ $t('خصائص النظام') }}</router-link>.</UiAlert>
    <UiError v-if="error" @retry="load" />
    <div class="grid auto-2">
      <template v-if="loading"><div v-for="i in 2" :key="i" class="panel panel-body"><UiSkeleton :lines="4" /></div></template>
      <article v-for="b in data?.branches" :key="b.id" class="panel settle">
        <div class="panel-head">
          <div class="hstack"><h2>{{ b.name }}</h2><UiBadge v-if="b.is_main" tone="primary">{{ $t('رئيسي') }}</UiBadge><UiStatus v-if="b.status !== 'active'" status="inactive" /></div>
          <UiButton v-if="can('branch.manage')" size="sm" icon="edit" variant="ghost" @click="openBranch(b)">{{ $t('تعديل') }}</UiButton>
        </div>
        <div class="panel-body stack">
          <dl class="kv">
            <dt>{{ $t('الكود') }}</dt><dd class="mono ltr">{{ b.code }}</dd>
            <dt>{{ $t('العنوان') }}</dt><dd>{{ [b.city, b.address].filter(Boolean).join(' — ') || '—' }}</dd>
            <dt>{{ $t('التليفون') }}</dt><dd class="mono ltr">{{ b.phone || '—' }}</dd>
            <dt>{{ $t('الموظفون المخصصون') }}</dt><dd class="num">{{ b.staff_count }}</dd>
          </dl>
          <div class="stack sm-gap">
            <span class="label">{{ $t('المخازن') }}</span>
            <div v-for="w in b.warehouses" :key="w.id" class="wh"><UiIcon name="warehouse" :size="16" /><span class="grow">{{ w.name }} <span class="caption t-3 mono ltr">{{ w.code }}</span></span><UiBadge v-if="w.is_default">{{ $t('أساسي') }}</UiBadge><UiStatus v-if="w.status !== 'active'" status="inactive" /><button v-if="can('branch.manage')" type="button" class="link-btn caption" @click="openWh(w)">{{ $t('تعديل') }}</button></div>
          </div>
        </div>
      </article>
      <article v-if="data?.central_warehouses.length" class="panel">
        <div class="panel-head"><h2>{{ $t('مخازن مركزية') }}</h2></div>
        <div class="panel-body stack sm-gap">
          <div v-for="w in data.central_warehouses" :key="w.id" class="wh"><UiIcon name="warehouse" :size="16" /><span class="grow">{{ w.name }} <span class="caption t-3 mono ltr">{{ w.code }}</span></span><UiBadge>{{ KIND[w.kind] }}</UiBadge><button v-if="can('branch.manage')" type="button" class="link-btn caption" @click="openWh(w)">{{ $t('تعديل') }}</button></div>
        </div>
      </article>
    </div>

    <article v-if="hasModule('pos')" class="panel">
      <div class="panel-head">
        <h2>{{ $t('نقاط البيع') }}</h2>
        <UiButton v-if="can('branch.manage')" size="sm" icon="plus" @click="openReg(null)">{{ $t('نقطة بيع') }}</UiButton>
      </div>
      <div class="panel-body stack sm-gap">
        <p v-if="!registers.length" class="caption t-3">{{ $t('كل جهاز كاشير بيبقى نقطة بيع لوحده، عشان الدرج والورديات ما يتلخبطوش.') }}</p>
        <div v-for="r in registers" :key="r.id" class="wh">
          <UiIcon name="cash" :size="16" />
          <span class="grow">{{ r.name }} <span class="caption t-3 mono ltr">{{ r.code }}</span><br><span class="caption t-3">{{ r.branch_name }}<template v-if="r.warehouse_name"> · {{ r.warehouse_name }}</template></span></span>
          <UiBadge v-if="r.open_shifts" tone="warning">{{ $t('وردية مفتوحة') }}</UiBadge>
          <UiBadge v-else-if="r.status !== 'active'" tone="neutral">{{ $t('موقوفة') }}</UiBadge>
          <UiBadge v-if="r.offline_enabled" tone="info">{{ $t('بتشتغل من غير نت') }}</UiBadge>
          <span class="caption t-3">{{ LAYOUTS[r.layout] }}</span>
          <button v-if="can('branch.manage')" type="button" class="link-btn caption" @click="openReg(r)">{{ $t('تعديل') }}</button>
        </div>
      </div>
    </article>

    <UiModal :open="rOpen" :title="rEdit ? $t('تعديل نقطة البيع') : $t('نقطة بيع جديدة')" @close="rOpen = false">
      <div class="stack">
        <UiField :label="$t('الاسم')" required v-slot="x"><UiInput :id="x.id" v-model="rf.name" :placeholder="$t('مثال: كاشير ١')" /></UiField>
        <UiField :label="$t('الكود')" required v-slot="x"><UiInput :id="x.id" v-model="rf.code" mono /></UiField>
        <UiField :label="$t('الفرع')" required v-slot="x"><UiSelect :id="x.id" v-model="rf.branch_id" :options="(data?.branches || []).map((b: any) => ({ value: b.id, label: b.name }))" /></UiField>
        <UiField :label="$t('يبيع من مخزن')" :hint="$t('سيبه فاضي عشان ياخد المخزن الأساسي بتاع الفرع')" v-slot="x">
          <UiSelect :id="x.id" v-model="rf.warehouse_id" :options="[{ value: '', label: $t('المخزن الأساسي للفرع') }, ...warehouseOptions]" />
        </UiField>
        <UiField :label="$t('شكل الشاشة')" :hint="$t('«حسب شكل المتجر» بيختار الشكل المناسب لوحده')" v-slot="x">
          <UiSelect :id="x.id" v-model="rf.layout" :options="Object.entries(LAYOUTS).map(([value, label]) => ({ value, label }))" />
        </UiField>
        <UiSwitch v-model="rf.active" :label="$t('نقطة البيع شغالة')" />
        <UiSwitch v-model="rf.offline" :label="$t('تكمّل بيع لو النت فصل')"
                  :hint="$t('بتنزّل نسخة من الكتالوج على الجهاز وتبيع منها بالسعر المعلن — من غير عروض ولا نقط ولا آجل — والفواتير بتترفع لوحدها أول ما النت يرجع.')" />
        <UiAlert v-if="rErr" tone="danger">{{ rErr }}</UiAlert>
      </div>
      <template #footer><UiButton variant="primary" :loading="busy" :disabled="!rf.name || !rf.code || !rf.branch_id" @click="saveReg">{{ $t('حفظ') }}</UiButton><UiButton variant="ghost" @click="rOpen = false">{{ $t('إلغاء') }}</UiButton></template>
    </UiModal>

    <UiDrawer :open="bDrawer" :title="bEdit ? $t('تعديل الفرع') : $t('فرع جديد')" @close="bDrawer = false">
      <form class="stack" @submit.prevent="saveBranch" novalidate>
        <div class="form-grid">
          <UiField :label="$t('اسم الفرع')" required v-slot="x"><UiInput :id="x.id" v-model="bf.name" /></UiField>
          <UiField :label="$t('كود الفرع')" :hint="$t('اختياري، بيتعمل تلقائيًا')" v-slot="x"><UiInput :id="x.id" v-model="bf.code" mono /></UiField>
          <UiField :label="$t('المدينة / المنطقة')" v-slot="x"><UiInput :id="x.id" v-model="bf.city" /></UiField>
          <UiField :label="$t('تليفون الفرع')" v-slot="x"><UiInput :id="x.id" v-model="bf.phone" mono inputmode="tel" /></UiField>
        </div>
        <UiField :label="$t('العنوان بالتفصيل')" :hint="$t('بيظهر للعميل في رسالة «طلبك جاهز للاستلام»')" v-slot="x"><UiTextarea :id="x.id" v-model="bf.address" :rows="2" /></UiField>
        <UiAlert v-if="bErr" tone="danger">{{ bErr }}</UiAlert>
      </form>
      <template #footer>
        <UiButton variant="primary" :loading="busy" :disabled="!bf.name" @click="saveBranch">{{ $t('حفظ') }}</UiButton>
        <UiButton variant="ghost" @click="bDrawer = false">{{ $t('إلغاء') }}</UiButton>
        <div class="grow"></div>
        <UiButton v-if="bEdit && !bEdit.is_main" :variant="bEdit.status === 'active' ? 'danger' : 'secondary'" @click="toggleBranch">{{ bEdit.status === 'active' ? $t('إيقاف الفرع') : $t('تفعيل الفرع') }}</UiButton>
      </template>
    </UiDrawer>

    <UiModal :open="wOpen" :title="wEdit ? $t('تعديل المخزن') : $t('مخزن جديد')" @close="wOpen = false">
      <div class="stack">
        <UiField :label="$t('اسم المخزن')" required v-slot="x"><UiInput :id="x.id" v-model="wf.name" /></UiField>
        <template v-if="!wEdit">
          <UiField :label="$t('الكود')" required v-slot="x"><UiInput :id="x.id" v-model="wf.code" mono /></UiField>
          <UiField :label="$t('النوع')" v-slot="x"><UiSelect :id="x.id" v-model="wf.kind" :options="Object.entries(KIND).map(([value, label]) => ({ value, label }))" /></UiField>
          <UiField :label="$t('تابع لفرع')" v-slot="x"><UiSelect :id="x.id" v-model="wf.branch_id" :options="[{ value: '', label: $t('مخزن مركزي (مش تابع لفرع)') }, ...(data?.branches || []).map((b: any) => ({ value: b.id, label: b.name }))]" /></UiField>
        </template>
        <UiSwitch v-else v-model="wf.active" :label="$t('المخزن شغال')" :disabled="wEdit.is_default" :hint="wEdit.is_default ? $t('المخزن الأساسي للفرع لا يتوقف') : ''" />
        <UiAlert v-if="wErr" tone="danger">{{ wErr }}</UiAlert>
      </div>
      <template #footer><UiButton variant="primary" :loading="busy" :disabled="!wf.name || (!wEdit && !wf.code)" @click="saveWh">{{ $t('حفظ') }}</UiButton><UiButton variant="ghost" @click="wOpen = false">{{ $t('إلغاء') }}</UiButton></template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useRoute } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiButton, UiBadge, UiStatus, UiIcon, UiDrawer, UiModal, UiField, UiInput, UiTextarea, UiSelect, UiSwitch, UiAlert, UiSkeleton, UiError, toast, confirm } from '../../ui';
import { api, errText } from '../../api';
import { can, hasModule, loadMe } from '../session';
import { t } from '../../i18n';

const route = useRoute();
const KIND: Record<string, string> = { store: t('مخزن فرع'), central: t('مخزن مركزي'), transit: t('بضاعة في الطريق'), damaged: t('تالف ومرتجعات') };
const data = ref<any>(null); const loading = ref(true); const error = ref<any>(null); const busy = ref(false);
async function load() {
  error.value = null;
  try {
    data.value = await api.get('/api/v1/branches');
    if (hasModule('pos') && can('branch.view')) registers.value = await api.get('/api/v1/registers');
  } catch (e) { error.value = e; } finally { loading.value = false; }
}

/* ---------- registers (one per till) ---------- */
const LAYOUTS: Record<string, string> = { auto: t('حسب شكل المتجر'), scan: t('مسح وكيبورد'), grid: t('شبكة صور'), touch: t('لمس') };
const registers = ref<any[]>([]); const rOpen = ref(false); const rEdit = ref<any>(null); const rErr = ref('');
const rf = reactive({ name: '', code: '', branch_id: '', warehouse_id: '', layout: 'auto', active: true, offline: false });
const warehouseOptions = computed(() => (data.value?.branches || []).flatMap((b: any) => (b.warehouses || []).map((w: any) => ({ value: w.id, label: `${w.name} — ${b.name}` }))).concat((data.value?.central_warehouses || []).map((w: any) => ({ value: w.id, label: w.name }))));
function openReg(r: any) {
  rEdit.value = r; rErr.value = '';
  Object.assign(rf, r
    ? { name: r.name, code: r.code, branch_id: r.branch_id, warehouse_id: r.warehouse_id || '', layout: r.layout, active: r.status === 'active', offline: !!r.offline_enabled }
    : { name: '', code: `K${registers.value.length + 1}`, branch_id: data.value?.branches?.[0]?.id || '', warehouse_id: '', layout: 'auto', active: true, offline: false });
  rOpen.value = true;
}
async function saveReg() {
  busy.value = true; rErr.value = '';
  const body = { name: rf.name, code: rf.code, branch_id: rf.branch_id, warehouse_id: rf.warehouse_id || null, layout: rf.layout, status: rf.active ? 'active' : 'inactive', offline_enabled: rf.offline };
  try {
    if (rEdit.value) await api.put(`/api/v1/registers/${rEdit.value.id}`, body); else await api.post('/api/v1/registers', body);
    rOpen.value = false; await load(); toast.success(t('تم الحفظ'));
  } catch (e) { rErr.value = errText(e); } finally { busy.value = false; }
}

const bDrawer = ref(false); const bEdit = ref<any>(null); const bErr = ref('');
const bf = reactive({ name: '', code: '', city: '', phone: '', address: '' });
function openBranch(b: any) { bEdit.value = b; bErr.value = ''; Object.assign(bf, b ? { name: b.name, code: b.code, city: b.city || '', phone: b.phone || '', address: b.address || '' } : { name: '', code: '', city: '', phone: '', address: '' }); bDrawer.value = true; }
async function saveBranch() {
  busy.value = true; bErr.value = '';
  const body = { name: bf.name, code: bf.code || undefined, city: bf.city || null, phone: bf.phone || null, address: bf.address || null };
  try { if (bEdit.value) await api.put(`/api/v1/branches/${bEdit.value.id}`, body); else await api.post('/api/v1/branches', body); toast.success(t('تم حفظ الفرع')); bDrawer.value = false; await load(); loadMe(); }
  catch (e) { bErr.value = errText(e); } finally { busy.value = false; }
}
async function toggleBranch() {
  const b = bEdit.value; const off = b.status === 'active';
  if (off && !(await confirm({ title: t('إيقاف فرع «{0}»؟', [b.name]), message: t('الفرع هيختفي من الكاشير والطلبات لحد ما ترجع تفعّله. مفيش بيانات بتتمسح.'), confirmLabel: t('إيقاف'), danger: true }))) return;
  try { await api.post(`/api/v1/branches/${b.id}/status`, { status: off ? 'inactive' : 'active' }); bDrawer.value = false; load(); } catch (e) { toast.error(errText(e)); }
}

const wOpen = ref(false); const wEdit = ref<any>(null); const wErr = ref('');
const wf = reactive({ name: '', code: '', kind: 'central', branch_id: '', active: true });
function openWh(w: any) { wEdit.value = w; wErr.value = ''; Object.assign(wf, w ? { name: w.name, code: w.code, kind: w.kind, branch_id: w.branch_id || '', active: w.status === 'active' } : { name: '', code: '', kind: 'central', branch_id: '', active: true }); wOpen.value = true; }
async function saveWh() {
  busy.value = true; wErr.value = '';
  try {
    if (wEdit.value) await api.put(`/api/v1/warehouses/${wEdit.value.id}`, { name: wf.name, status: wf.active ? 'active' : 'inactive' });
    else await api.post('/api/v1/warehouses', { name: wf.name, code: wf.code, kind: wf.kind, branch_id: wf.branch_id || null });
    toast.success(t('تم حفظ المخزن')); wOpen.value = false; load();
  } catch (e) { wErr.value = errText(e); } finally { busy.value = false; }
}
onMounted(async () => { await load(); if (route.query.new && can('branch.manage')) openBranch(null); });
</script>
<style>
.wh{display:flex;align-items:center;gap:10px;padding:10px 12px;border:1px solid var(--line);border-radius:var(--r-2);font-size:var(--fs-sm)}
</style>
