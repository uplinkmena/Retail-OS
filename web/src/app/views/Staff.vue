<template>
  <div class="stack lg">
    <PageHeader :title="$t('الموظفون')" :description="$t('أضف الكاشير والمديرين والفنيين، وحدد لكل واحد صلاحياته وفروعه. كلمات المرور مشفرة ومحدش يقدر يشوفها.')">
      <template #actions><UiButton v-if="can('user.manage')" variant="primary" icon="plus" @click="openNew">{{ $t('إضافة موظف') }}</UiButton></template>
    </PageHeader>

    <div class="filters">
      <UiInput v-model="f.q" icon="search" :placeholder="$t('ابحث بالاسم أو اسم المستخدم أو الموبايل')" class="grow" />
      <UiSelect v-model="f.status" :options="[{ value: '', label: $t('كل الحالات') }, { value: 'active', label: $t('نشط') }, { value: 'disabled', label: $t('موقوف') }]" />
      <UiSelect v-model="f.role_id" :options="[{ value: '', label: $t('كل الأدوار') }, ...roles.map((r) => ({ value: r.id, label: r.name }))]" />
      <UiSelect v-if="branches.length > 1" v-model="f.branch_id" :options="[{ value: '', label: $t('كل الفروع') }, ...branches.map((b) => ({ value: b.id, label: b.name }))]" />
    </div>

    <UiError v-if="error" :request-id="error?.body?.request_id" @retry="load" />
    <section v-else class="panel">
      <UiTable :columns="columns" :rows="items" :loading="loading" clickable @row-click="openEdit" :empty-title="$t('لا يوجد موظفين بهذا البحث')">
        <template #cell-name="{ row }"><span class="hstack"><span class="st-av" aria-hidden="true">{{ row.name.charAt(0) }}</span><span class="stack" style="gap:0"><strong>{{ row.name }}</strong><span class="caption t-3 mono ltr" style="text-align:start">{{ row.username }}</span></span></span></template>
        <template #cell-roles="{ row }"><span class="row"><UiBadge v-for="r in row.roles" :key="r.id" :tone="row.is_owner ? 'primary' : 'neutral'">{{ r.name }}</UiBadge></span></template>
        <template #cell-branches="{ row }"><span class="sm t-2">{{ row.all_branches ? $t('كل الفروع') : row.branches.map((b: any) => b.name).join('، ') || '—' }}</span></template>
        <template #cell-status="{ row }"><UiStatus :status="row.status === 'active' ? 'active' : 'disabled'" /><UiBadge v-if="row.must_change_password" tone="warning" style="margin-inline-start:6px">{{ $t('كلمة مرور مؤقتة') }}</UiBadge></template>
        <template #cell-last_login_at="{ row }"><span class="sm t-2">{{ row.last_login_at ? fmtRel(row.last_login_at) : $t('لم يدخل بعد') }}</span></template>
      </UiTable>
      <div class="panel-foot"><UiPagination :offset="f.offset" :limit="50" :count="items.length" :total="total" @change="(o: number) => (f.offset = o)" /></div>
    </section>

    <!-- create / edit -->
    <UiDrawer :open="drawer" :title="editing ? $t('تعديل موظف') : $t('موظف جديد')" :subtitle="editing ? editing.username : ''" width="560px" @close="drawer = false">
      <form class="stack" @submit.prevent="save" novalidate>
        <div class="form-grid">
          <UiField :label="$t('الاسم')" required v-slot="x"><UiInput :id="x.id" v-model="form.name" autocomplete="off" /></UiField>
          <UiField :label="$t('اسم المستخدم')" required :hint="$t('للدخول: حروف إنجليزي صغيرة وأرقام و . - _')" v-slot="x"><UiInput :id="x.id" v-model="form.username" mono autocomplete="off" /></UiField>
          <UiField :label="$t('الموبايل')" v-slot="x"><UiInput :id="x.id" v-model="form.phone" mono inputmode="tel" /></UiField>
          <UiField :label="$t('البريد الإلكتروني')" v-slot="x"><UiInput :id="x.id" v-model="form.email" mono type="email" /></UiField>
        </div>
        <UiField v-if="!editing" :label="$t('كلمة المرور')" :hint="$t('سيبها فاضية ونعمل كلمة مرور مؤقتة تظهر لك مرة واحدة. الموظف هيغيّرها أول ما يدخل.')" v-slot="x"><UiInput :id="x.id" v-model="form.password" type="password" autocomplete="new-password" /></UiField>

        <fieldset class="fs">
          <legend class="label">{{ $t('الأدوار') }}</legend>
          <div class="role-grid">
            <label v-for="r in roles" :key="r.id" class="role-opt" :class="{ on: form.role_ids.includes(r.id), locked: !grantable(r) }">
              <input type="checkbox" :value="r.id" v-model="form.role_ids" :disabled="!grantable(r)" />
              <span class="grow"><strong>{{ r.name }}</strong><span class="caption t-3">{{ $t('{0} صلاحية', [r.permissions.length]) }}</span></span>
            </label>
          </div>
        </fieldset>

        <fieldset class="fs">
          <legend class="label">{{ $t('الفروع') }}</legend>
          <UiSwitch v-model="form.all_branches" :label="$t('كل الفروع')" :hint="$t('يشوف ويشتغل على كل الفروع الحالية واللي هتتضاف بعدين')" :disabled="!me?.user.all_branches" />
          <div v-if="!form.all_branches" class="row">
            <label v-for="b in branches" :key="b.id" class="chip" :class="{ on: form.branch_ids.includes(b.id) }"><input type="checkbox" class="sr-only" :value="b.id" v-model="form.branch_ids" />{{ b.name }}</label>
          </div>
        </fieldset>
        <UiAlert v-if="formErr" tone="danger">{{ formErr }}</UiAlert>
      </form>
      <template #footer>
        <UiButton variant="primary" :loading="busy" @click="save">{{ editing ? $t('حفظ التعديلات') : $t('إضافة الموظف') }}</UiButton>
        <UiButton variant="ghost" @click="drawer = false">{{ $t('إلغاء') }}</UiButton>
        <div class="grow"></div>
        <UiMenu v-if="editing && editing.id !== me?.user.id" :items="editMenu" align="end"><template #trigger><UiButton icon="dots" :aria-label="$t('إجراءات أخرى')" /></template></UiMenu>
      </template>
    </UiDrawer>

    <!-- one-time password -->
    <UiModal :open="!!secret" :title="$t('كلمة المرور المؤقتة')" size="sm" locked @close="secret = null">
      <div class="stack">
        <p class="sm">{{ $t('ادّي كلمة المرور دي لـ {0}. هتظهر مرة واحدة بس، وهيغيّرها أول ما يدخل.', [secret?.name]) }}</p>
        <dl class="kv"><dt>{{ $t('كود المكان') }}</dt><dd class="mono ltr">{{ me?.tenant.slug }}</dd><dt>{{ $t('اسم المستخدم') }}</dt><dd class="mono ltr">{{ secret?.username }}</dd></dl>
        <UiSecret :secret="secret?.password || ''" :title="$t('انسخها الآن')" :text="$t('بعد ما تقفل النافذة دي مش هتقدر تشوفها تاني، لكن تقدر تعمل واحدة جديدة في أي وقت.')" @acknowledge="(v: boolean) => (ack = v)" />
      </div>
      <template #footer><UiButton variant="primary" :disabled="!ack" @click="secret = null">{{ $t('تمام، نسختها') }}</UiButton></template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiButton, UiInput, UiSelect, UiTable, UiBadge, UiStatus, UiPagination, UiDrawer, UiField, UiSwitch, UiAlert, UiModal, UiSecret, UiMenu, UiError, fmtRel, toast, confirm } from '../../ui';
import { api, errText, qs } from '../../api';
import { me, can, perms } from '../session';
import { useQueryState } from '../../shell/useQuery';
import { t } from '../../i18n';

const route = useRoute();
const f = useQueryState({ q: '', status: '', role_id: '', branch_id: '', offset: 0 });
const items = ref<any[]>([]); const total = ref(0); const loading = ref(true); const error = ref<any>(null);
const roles = ref<any[]>([]); const branches = ref<any[]>([]);
const columns = computed(() => [
  { key: 'name', label: t('الموظف') }, { key: 'roles', label: t('الأدوار') }, { key: 'branches', label: t('الفروع') },
  { key: 'status', label: t('الحالة') }, { key: 'last_login_at', label: t('آخر دخول') },
]);
async function load() {
  error.value = null;
  try { const r = await api.get(`/api/v1/users${qs({ ...f.value, limit: 50 })}`); items.value = r.items; total.value = r.total; }
  catch (e) { error.value = e; } finally { loading.value = false; }
}
let tm: any;
watch(f, () => { clearTimeout(tm); tm = setTimeout(load, 250); }, { deep: true });

// ---- form
const drawer = ref(false); const editing = ref<any>(null); const busy = ref(false); const formErr = ref('');
const blank = () => ({ name: '', username: '', phone: '', email: '', password: '', role_ids: [] as string[], all_branches: false, branch_ids: [] as string[] });
const form = reactive(blank());
const grantable = (r: any) => me.value?.user.is_owner || (!r.is_system && r.permissions.every((p: string) => perms.value.has(p)));
function openNew() { Object.assign(form, blank()); if (branches.value.length === 1) form.branch_ids = [branches.value[0].id]; editing.value = null; formErr.value = ''; drawer.value = true; }
function openEdit(u: any) {
  if (!can('user.manage')) return;
  editing.value = u; formErr.value = '';
  Object.assign(form, { name: u.name, username: u.username, phone: u.phone || '', email: u.email || '', password: '', role_ids: u.roles.map((r: any) => r.id), all_branches: u.all_branches, branch_ids: u.branches.map((b: any) => b.id) });
  drawer.value = true;
}
async function save() {
  formErr.value = ''; busy.value = true;
  const body: any = { name: form.name, username: form.username, phone: form.phone || null, email: form.email || null, role_ids: form.role_ids, all_branches: form.all_branches, branch_ids: form.all_branches ? [] : form.branch_ids };
  try {
    if (editing.value) { await api.put(`/api/v1/users/${editing.value.id}`, body); toast.success(t('تم حفظ بيانات الموظف')); }
    else {
      if (form.password) body.password = form.password;
      const r = await api.post('/api/v1/users', body);
      toast.success(t('تمت إضافة الموظف'));
      if (r.temp_password) { secret.value = { name: r.user.name, username: r.user.username, password: r.temp_password }; ack.value = false; }
    }
    drawer.value = false; load();
  } catch (e) { formErr.value = errText(e); } finally { busy.value = false; }
}

// ---- actions
const secret = ref<any>(null); const ack = ref(false);
const editMenu = computed(() => {
  const u = editing.value; if (!u) return [];
  return [
    ...(can('user.password') ? [{ label: t('تعيين كلمة مرور جديدة'), icon: 'key', action: resetPassword }] : []),
    { label: u.status === 'active' ? t('إيقاف الموظف') : t('إعادة تفعيل الموظف'), icon: u.status === 'active' ? 'ban' : 'check', action: toggleStatus },
    { sep: true },
    { label: t('حذف الموظف'), icon: 'trash', danger: true, action: remove },
  ];
});
async function resetPassword() {
  const u = editing.value;
  if (!(await confirm({ title: t('كلمة مرور جديدة لـ {0}؟', [u.name]), message: t('هنعمل كلمة مرور مؤقتة جديدة وتظهر لك مرة واحدة. أي جهاز داخل بحسابه هيخرج فورًا.'), confirmLabel: t('إنشاء كلمة مرور') }))) return;
  try { const r = await api.post(`/api/v1/users/${u.id}/password`, {}); secret.value = { name: u.name, username: u.username, password: r.temp_password }; ack.value = false; drawer.value = false; load(); }
  catch (e) { toast.error(errText(e)); }
}
async function toggleStatus() {
  const u = editing.value; const off = u.status === 'active';
  if (off && !(await confirm({ title: t('إيقاف {0}؟', [u.name]), message: t('مش هيقدر يدخل النظام، وأي جلسة مفتوحة هتتقفل فورًا. بياناته ومبيعاته بتفضل محفوظة.'), confirmLabel: t('إيقاف'), danger: true }))) return;
  try { await api.post(`/api/v1/users/${u.id}/status`, { status: off ? 'disabled' : 'active' }); toast.success(off ? t('تم إيقاف الموظف') : t('تم تفعيل الموظف')); drawer.value = false; load(); }
  catch (e) { toast.error(errText(e)); }
}
async function remove() {
  const u = editing.value;
  if (!(await confirm({ title: t('حذف {0}؟', [u.name]), message: t('الحساب هيتقفل واسم المستخدم هيبقى متاح لموظف تاني. السجل القديم (المبيعات والتدقيق) بيفضل محفوظ باسمه.'), confirmLabel: t('حذف'), danger: true, typeToConfirm: u.username }))) return;
  try { await api.del(`/api/v1/users/${u.id}`); toast.success(t('تم حذف الموظف')); drawer.value = false; load(); }
  catch (e) { toast.error(errText(e)); }
}

onMounted(async () => {
  const [r, b] = await Promise.all([can('role.view') ? api.get('/api/v1/roles').catch(() => []) : Promise.resolve([]), api.get('/api/v1/branches').catch(() => ({ branches: [] }))]);
  roles.value = r; branches.value = b.branches;
  await load();
  if (route.query.new && can('user.manage')) openNew();
});
</script>
<style>
.st-av{width:34px;height:34px;flex:none;border-radius:50%;display:grid;place-items:center;background:var(--brand-soft);color:var(--brand-text);font-weight:700}
.fs{border:0;padding:0;margin:0;display:flex;flex-direction:column;gap:10px}
.role-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:8px}
.role-opt{display:flex;align-items:center;gap:10px;padding:10px 12px;border:1px solid var(--line);border-radius:var(--r-2);cursor:pointer}
.role-opt .grow{display:flex;flex-direction:column}
.role-opt.on{border-color:var(--brand);background:var(--brand-soft)}
.role-opt.locked{opacity:.5;cursor:not-allowed}
.role-opt input{width:16px;height:16px;accent-color:var(--brand)}
label.chip{cursor:pointer}
</style>
