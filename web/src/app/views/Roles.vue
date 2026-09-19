<template>
  <div class="stack lg">
    <PageHeader :title="$t('الأدوار والصلاحيات')" :description="$t('الدور = مجموعة صلاحيات. غيّر الدور مرة واحدة فيتغيّر لكل الموظفين اللي عليه. السيرفر بيتحقق من كل صلاحية، مش الشاشة بس.')">
      <template #actions><UiButton v-if="can('role.manage')" variant="primary" icon="plus" @click="openNew">{{ $t('دور جديد') }}</UiButton></template>
    </PageHeader>
    <UiError v-if="error" @retry="load" />
    <div v-else class="grid auto-3">
      <template v-if="loading"><div v-for="i in 6" :key="i" class="panel panel-body"><UiSkeleton :lines="3" /></div></template>
      <button v-for="r in roles" :key="r.id" type="button" class="pick role-card" @click="open(r)">
        <span class="row between"><strong>{{ r.name }}</strong><UiBadge v-if="r.is_system" tone="primary">{{ $t('ثابت') }}</UiBadge></span>
        <span class="caption t-3">{{ r.description || $t('{0} صلاحية', [r.permissions.length]) }}</span>
        <span class="row caption t-2"><UiIcon name="users" :size="14" />{{ $t('{0} موظف', [r.user_count]) }}</span>
        <span class="role-meter" aria-hidden="true"><i :style="{ width: Math.round((r.permissions.length / totalPerms) * 100) + '%' }"></i></span>
      </button>
    </div>

    <UiDrawer :open="drawer" :title="editing ? editing.name : $t('دور جديد')" :subtitle="editing?.is_system ? $t('دور المالك فيه كل الصلاحيات دايمًا ولا يتعدّل') : ''" width="720px" @close="drawer = false">
      <div class="stack">
        <div class="form-grid">
          <UiField :label="$t('اسم الدور')" required v-slot="x"><UiInput :id="x.id" v-model="form.name" :disabled="readOnly" /></UiField>
          <UiField v-if="!editing" :label="$t('ابدأ من دور جاهز')" v-slot="x"><UiSelect :id="x.id" v-model="preset" :options="[{ value: '', label: $t('بدون') }, ...presets.map((p) => ({ value: p.code, label: L(p) }))]" /></UiField>
        </div>
        <UiField :label="$t('وصف مختصر')" v-slot="x"><UiInput :id="x.id" v-model="form.description" :disabled="readOnly" /></UiField>
        <div class="row between"><span class="label">{{ $t('الصلاحيات ({0})', [form.permissions.length]) }}</span><span v-if="!readOnly" class="caption t-3">{{ $t('الصلاحيات الباهتة مش معاك، فمش هتقدر تديها لغيرك.') }}</span></div>
        <section v-for="g in groups" :key="g.key" class="perm-group">
          <header class="row between">
            <strong class="sm">{{ L(g) }}</strong>
            <button v-if="!readOnly" type="button" class="link-btn caption" @click="toggleGroup(g)">{{ groupAll(g) ? $t('إلغاء الكل') : $t('تحديد الكل') }}</button>
          </header>
          <div class="perm-list">
            <label v-for="p in g.permissions" :key="p.key" class="perm" :class="{ on: form.permissions.includes(p.key), locked: readOnly || !mine(p.key) }">
              <input type="checkbox" :value="p.key" v-model="form.permissions" :disabled="readOnly || !mine(p.key)" />
              <span>{{ L(p) }}</span>
            </label>
          </div>
        </section>
        <UiAlert v-if="formErr" tone="danger">{{ formErr }}</UiAlert>
      </div>
      <template #footer v-if="!readOnly">
        <UiButton variant="primary" :loading="busy" :disabled="!form.name" @click="save">{{ editing ? $t('حفظ الدور') : $t('إنشاء الدور') }}</UiButton>
        <UiButton variant="ghost" @click="drawer = false">{{ $t('إلغاء') }}</UiButton>
        <div class="grow"></div>
        <UiButton v-if="editing" variant="danger" icon="trash" @click="remove">{{ $t('حذف') }}</UiButton>
      </template>
    </UiDrawer>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiButton, UiBadge, UiIcon, UiDrawer, UiField, UiInput, UiSelect, UiAlert, UiSkeleton, UiError, toast, confirm } from '../../ui';
import { api, errText } from '../../api';
import { me, can, perms } from '../session';
import { t, L } from '../../i18n';

const roles = ref<any[]>([]); const groups = ref<any[]>([]); const presets = ref<any[]>([]);
const loading = ref(true); const error = ref<any>(null);
const totalPerms = computed(() => groups.value.reduce((n, g) => n + g.permissions.length, 0) || 1);
async function load() {
  error.value = null;
  try { const [r, p] = await Promise.all([api.get('/api/v1/roles'), api.get('/api/v1/permissions')]); roles.value = r; groups.value = p.groups; presets.value = p.presets; }
  catch (e) { error.value = e; } finally { loading.value = false; }
}
const drawer = ref(false); const editing = ref<any>(null); const busy = ref(false); const formErr = ref(''); const preset = ref('');
const form = reactive({ name: '', description: '', permissions: [] as string[] });
const readOnly = computed(() => !can('role.manage') || !!editing.value?.is_system);
const mine = (p: string) => me.value?.user.is_owner || perms.value.has(p);
const groupAll = (g: any) => g.permissions.every((p: any) => form.permissions.includes(p.key));
function toggleGroup(g: any) {
  const keys = g.permissions.map((p: any) => p.key).filter(mine);
  form.permissions = groupAll(g) ? form.permissions.filter((k) => !keys.includes(k)) : Array.from(new Set([...form.permissions, ...keys]));
}
watch(preset, (c) => { const p = presets.value.find((x) => x.code === c); if (p) { form.permissions = p.permissions.filter(mine); if (!form.name) form.name = p.ar; } });
function openNew() { editing.value = null; preset.value = ''; Object.assign(form, { name: '', description: '', permissions: [] }); formErr.value = ''; drawer.value = true; }
function open(r: any) { editing.value = r; Object.assign(form, { name: r.name, description: r.description || '', permissions: [...r.permissions] }); formErr.value = ''; drawer.value = true; }
async function save() {
  busy.value = true; formErr.value = '';
  try {
    const body = { name: form.name, description: form.description || null, permissions: form.permissions };
    if (editing.value) await api.put(`/api/v1/roles/${editing.value.id}`, body); else await api.post('/api/v1/roles', body);
    toast.success(t('تم حفظ الدور')); drawer.value = false; load();
  } catch (e) { formErr.value = errText(e); } finally { busy.value = false; }
}
async function remove() {
  const r = editing.value;
  if (!(await confirm({ title: t('حذف دور «{0}»؟', [r.name]), message: r.user_count ? t('الدور مستخدم مع {0} موظف. غيّر أدوارهم الأول.', [r.user_count]) : t('مفيش موظفين على الدور ده.'), confirmLabel: t('حذف'), danger: true }))) return;
  try { await api.del(`/api/v1/roles/${r.id}`); toast.success(t('تم حذف الدور')); drawer.value = false; load(); } catch (e) { toast.error(errText(e)); }
}
onMounted(load);
</script>
<style>
.role-card{gap:10px;min-height:128px}
.role-meter{display:block;height:4px;border-radius:2px;background:var(--tile-3);overflow:hidden;margin-top:auto}
.role-meter i{display:block;height:100%;background:var(--brand)}
.perm-group{display:flex;flex-direction:column;gap:8px;padding:12px 14px;border:1px solid var(--line);border-radius:var(--r-2)}
.perm-list{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:4px 12px}
.perm{display:flex;align-items:center;gap:10px;padding:6px 4px;font-size:var(--fs-sm);cursor:pointer;border-radius:var(--r-1)}
.perm input{width:16px;height:16px;flex:none;accent-color:var(--brand)}
.perm.on{color:var(--ink);font-weight:500}
.perm.locked{opacity:.45;cursor:not-allowed}
</style>
