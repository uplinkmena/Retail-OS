<template>
  <div class="stack lg">
    <PageHeader :title="$t('الطلاب')" :description="$t('كل طالب بكارنيه عليه كوده، ومجموعاته، وولي أمره اللي بيجيله الغياب والدرجات.')">
      <template #actions>
        <UiButton variant="outline" icon="printer" to="/tutor/cards">{{ $t('اطبع الكارنيهات') }}</UiButton>
        <UiButton v-if="can('tutor.fees')" variant="primary" icon="plus" @click="edit(null)">{{ $t('طالب جديد') }}</UiButton>
      </template>
    </PageHeader>
    <UiInput v-model="q" icon="search" :placeholder="$t('دوّر بالاسم أو الكود أو موبايل ولي الأمر')" @update:model-value="debounced" />
    <section class="panel">
      <UiSkeleton v-if="!items" :lines="6" style="padding:18px" />
      <UiEmpty v-else-if="!items.length" icon="users" :title="$t('لسه مفيش طلاب')" />
      <ul v-else class="tr-list">
        <li v-for="s in items" :key="s.id"><button type="button" class="tr-row link ts-row" @click="openStudent(s)">
          <span class="ts-code">{{ s.code }}</span>
          <span class="tr-main"><strong class="sm">{{ s.name }}</strong><span class="caption t-3">{{ [s.grade, s.groups].filter(Boolean).join('، ') || '—' }}</span></span>
          <span v-if="s.parent_phone" class="caption t-2" dir="ltr">{{ s.parent_phone }}</span>
        </button></li>
      </ul>
    </section>

    <UiModal :open="!!f" :title="f?.id ? $t('تعديل الطالب') : $t('طالب جديد')" size="lg" @close="f = null">
      <div v-if="f" class="stack">
        <div class="tr-grid2">
          <UiField :label="$t('اسم الطالب')" required><UiInput v-model="f.name" /></UiField>
          <UiField :label="$t('الصف')"><UiInput v-model="f.grade" :placeholder="$t('تالتة ثانوي')" /></UiField>
          <UiField :label="$t('المدرسة')"><UiInput v-model="f.school" /></UiField>
          <UiField :label="$t('موبايل الطالب')"><UiInput v-model="f.phone" inputmode="tel" dir="ltr" /></UiField>
          <UiField :label="$t('ولي الأمر')"><UiInput v-model="f.parent_name" /></UiField>
          <UiField :label="$t('موبايل ولي الأمر')" :hint="$t('بيجيله الغياب والدرجات')"><UiInput v-model="f.parent_phone" inputmode="tel" dir="ltr" /></UiField>
        </div>
        <div class="stack" style="gap:6px"><span class="sm t-2">{{ $t('المجموعات') }}</span>
          <div class="vci-chips"><button v-for="g in groups" :key="g.id" type="button" class="bk-chip" :class="{ on: f.groups.includes(g.id) }" @click="toggle(g.id)">{{ g.name }}</button></div></div>
      </div>
      <template #footer><UiButton variant="primary" icon="check" :loading="busy" :disabled="!f?.name?.trim()" @click="save">{{ $t('احفظ') }}</UiButton></template>
    </UiModal>

    <UiDrawer :open="!!st" :title="st?.student.name || ''" :subtitle="st?.student.code" width="600px" @close="st = null">
      <div v-if="st" class="stack">
        <div class="row" style="gap:8px;flex-wrap:wrap">
          <UiButton size="sm" variant="outline" icon="printer" :to="`/tutor/cards?ids=${st.student.id}`">{{ $t('اطبع الكارنيه') }}</UiButton>
          <UiButton v-if="can('tutor.fees')" size="sm" variant="ghost" icon="edit" @click="edit(st.student)">{{ $t('تعديل') }}</UiButton>
        </div>
        <section><h3 class="ts-h">{{ $t('المجموعات') }}</h3>
          <ul class="tr-list"><li v-for="g in st.groups" :key="g.id" class="tr-row"><span class="tr-main"><strong class="sm">{{ g.name }}</strong><span class="caption t-3">{{ g.days_text }}، {{ g.starts_at }}</span></span>
            <span class="caption t-2">{{ $t('حضر {0} في آخر شهر', [g.came_30]) }}</span></li></ul></section>
        <section><h3 class="ts-h">{{ $t('الاشتراكات') }}</h3>
          <p v-if="!st.fees.length" class="caption t-3">{{ $t('لسه مفيش اشتراكات مدفوعة.') }}</p>
          <div v-for="x in st.fees" :key="x.id" class="nf-row"><span class="grow sm">{{ x.month }}، {{ x.group_name }}</span><span class="sm tr-num">{{ fmtMoney(x.amount, cur) }}</span></div></section>
        <section><h3 class="ts-h">{{ $t('الدرجات') }}</h3>
          <p v-if="!st.grades.length" class="caption t-3">{{ $t('لسه مفيش درجات.') }}</p>
          <div v-for="x in st.grades" :key="x.id" class="nf-row"><span class="grow sm">{{ x.title }}، {{ x.group_name }}</span><span class="sm tr-num"><b>{{ fmtNum(x.score, 1) }}</b> / {{ fmtNum(x.out_of) }}</span></div></section>
      </div>
    </UiDrawer>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiButton, UiDrawer, UiEmpty, UiField, UiInput, UiModal, UiSkeleton, fmtMoney, fmtNum, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import '../bookings.css';
import '../nursery.css';
import '../trades.css';

/** Students: each with a coded card, their groups, fees and marks. */
const route = useRoute();
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const q = ref(''); const items = ref<any[] | null>(null); const groups = ref<any[]>([]); const busy = ref(false); const f = ref<any>(null); const st = ref<any>(null);
async function load() { try { items.value = (await api.get('/api/v1/tutoring/students' + qs({ q: q.value }))).items; } catch (e) { toast.error(errText(e)); items.value = []; } }
let tm: any = null;
function debounced() { clearTimeout(tm); tm = setTimeout(load, 300); }
function edit(s: any) { f.value = s ? { ...s, groups: (st.value?.groups || []).map((g: any) => g.id) } : { id: null, name: '', grade: '', school: '', phone: '', parent_name: '', parent_phone: '', groups: [] }; }
function toggle(id: string) { const g = f.value.groups; const i = g.indexOf(id); if (i >= 0) g.splice(i, 1); else g.push(id); }
async function save() {
  busy.value = true;
  const b = { name: f.value.name.trim(), grade: f.value.grade || null, school: f.value.school || null, phone: f.value.phone || null, parent_name: f.value.parent_name || null, parent_phone: f.value.parent_phone || null, groups: f.value.groups };
  try {
    const r = f.value.id ? await api.put(`/api/v1/tutoring/students/${f.value.id}`, b) : await api.post('/api/v1/tutoring/students', b);
    toast.success(f.value.id ? t('اتحفظ') : t('الطالب اتسجل بكود {0}', [r.code])); f.value = null; await load(); if (st.value) await openStudent(st.value.student);
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
async function openStudent(s: any) { try { st.value = await api.get(`/api/v1/tutoring/students/${s.id}`); } catch (e) { toast.error(errText(e)); } }
onMounted(async () => {
  load();
  try { groups.value = (await api.get('/api/v1/tutoring/groups')).items; } catch { groups.value = []; }
  if (route.query.new && can('tutor.fees')) edit(null);
});
</script>
<style>
.vci-chips{display:flex;flex-wrap:wrap;gap:8px}
.ts-row{width:100%;background:none;border:0;border-top:1px solid var(--line);font:inherit;text-align:start}
.tr-list li:first-child .ts-row{border-top:0}
.ts-code{font-family:var(--mono, monospace);font-size:var(--fs-sm);color:var(--ink-2);min-width:76px}
.ts-h{font-size:var(--fs-body);margin:6px 0}
</style>
