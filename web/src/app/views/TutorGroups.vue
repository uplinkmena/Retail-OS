<template>
  <div class="stack lg">
    <PageHeader :title="$t('المجموعات والمدرسين')" :description="$t('كل مجموعة بمادتها وصفها ومدرسها ومواعيدها وسعر الشهر. افتح المجموعة تشوف الحضور وتسجّل درجات الامتحان.')">
      <template #actions>
        <UiButton v-if="can('tutor.manage')" variant="outline" icon="user" @click="editTeacher(null)">{{ $t('مدرس جديد') }}</UiButton>
        <UiButton v-if="can('tutor.manage')" variant="primary" icon="plus" @click="editGroup(null)">{{ $t('مجموعة جديدة') }}</UiButton>
      </template>
    </PageHeader>
    <section class="panel">
      <div class="panel-head"><h2>{{ $t('المجموعات') }}</h2></div>
      <div class="panel-body flush">
        <UiSkeleton v-if="!d" :lines="5" style="padding:18px" />
        <p v-else-if="!d.items.length" class="nf-none">{{ $t('لسه مفيش مجموعات.') }}</p>
        <ul class="tr-list">
          <li v-for="g in d?.items || []" :key="g.id" class="tr-row">
            <span class="tr-main"><strong class="sm">{{ g.name }}</strong><span class="caption t-3">{{ g.days_text }}، {{ g.starts_at }}<template v-if="g.teacher_name">، {{ g.teacher_name }}</template><template v-if="g.room">، {{ g.room }}</template></span></span>
            <span class="caption t-2 tr-num">{{ g.capacity ? `${g.enrolled} / ${g.capacity}` : $t('{0} طالب', [g.enrolled]) }}</span>
            <span class="sm tr-num">{{ fmtMoney(g.monthly_fee, cur) }}</span>
            <UiButton size="sm" variant="outline" @click="openGroup(g)">{{ $t('افتح') }}</UiButton>
            <UiButton v-if="can('tutor.manage')" size="sm" variant="ghost" icon="edit" :aria-label="$t('تعديل {0}', [g.name])" @click="editGroup(g)" />
          </li>
        </ul>
      </div>
    </section>
    <section class="panel">
      <div class="panel-head"><h2>{{ $t('المدرسين') }}</h2></div>
      <div class="panel-body flush">
        <p v-if="d && !d.teachers.length" class="nf-none">{{ $t('ضيف المدرسين بنسبتهم من الاشتراكات.') }}</p>
        <ul class="tr-list">
          <li v-for="x in d?.teachers || []" :key="x.id" class="tr-row">
            <span class="tr-main"><strong class="sm">{{ x.name }}</strong><span class="caption t-3">{{ [x.subject, x.phone].filter(Boolean).join('، ') }}</span></span>
            <span class="tr-chip">{{ $t('نسبته {0}٪', [fmtNum(x.share_pct)]) }}</span>
            <UiButton v-if="can('tutor.manage')" size="sm" variant="ghost" icon="edit" :aria-label="$t('تعديل {0}', [x.name])" @click="editTeacher(x)" />
          </li>
        </ul>
      </div>
    </section>

    <UiModal :open="!!grp" :title="grp?.id ? $t('تعديل المجموعة') : $t('مجموعة جديدة')" size="lg" @close="grp = null">
      <div v-if="grp" class="stack">
        <div class="tr-grid2">
          <UiField :label="$t('المادة')" required><UiInput v-model="grp.subject" :placeholder="$t('فيزياء')" /></UiField>
          <UiField :label="$t('الصف')" required><UiInput v-model="grp.grade" :placeholder="$t('تالتة ثانوي')" /></UiField>
          <UiField :label="$t('المدرس')"><UiSelect v-model="grp.teacher_id" :options="[{ value: null, label: $t('من غير') }, ...(d?.teachers || []).map((x: any) => ({ value: x.id, label: x.name }))]" /></UiField>
          <UiField :label="$t('القاعة')"><UiInput v-model="grp.room" /></UiField>
        </div>
        <div class="stack" style="gap:6px"><span class="sm t-2">{{ $t('الأيام') }}</span>
          <div class="vci-chips"><button v-for="(n, i) in d?.days || []" :key="i" type="button" class="bk-chip" :class="{ on: grp.days.includes(i) }" @click="toggleDay(i)">{{ n }}</button></div></div>
        <div class="tr-grid2">
          <UiField :label="$t('الساعة')"><UiInput v-model="grp.starts_at" type="time" /></UiField>
          <UiField :label="$t('مدة الحصة (دقيقة)')"><UiInput v-model="grp.minutes" inputmode="numeric" /></UiField>
          <UiField :label="$t('اشتراك الشهر')"><UiInput v-model="grp.monthly_fee" inputmode="decimal" /></UiField>
          <UiField :label="$t('أقصى عدد')"><UiInput v-model="grp.capacity" inputmode="numeric" /></UiField>
        </div>
        <UiField :label="$t('اسم المجموعة')" :hint="$t('سيبه فاضي ونكتبه من المادة والصف والميعاد')"><UiInput v-model="grp.name" /></UiField>
      </div>
      <template #footer><UiButton variant="primary" icon="check" :loading="busy" :disabled="!grp?.subject?.trim() || !grp?.grade?.trim() || !grp?.days.length" @click="saveGroup">{{ $t('احفظ') }}</UiButton></template>
    </UiModal>

    <UiModal :open="!!tch" :title="tch?.id ? $t('تعديل المدرس') : $t('مدرس جديد')" @close="tch = null">
      <div v-if="tch" class="stack">
        <UiField :label="$t('الاسم')" required><UiInput v-model="tch.name" :placeholder="$t('مستر أحمد')" /></UiField>
        <UiField :label="$t('المادة')"><UiInput v-model="tch.subject" /></UiField>
        <UiField :label="$t('الموبايل')"><UiInput v-model="tch.phone" inputmode="tel" dir="ltr" /></UiField>
        <UiField :label="$t('نسبته من الاشتراكات ٪')" :hint="$t('الباقي للسنتر')"><UiInput v-model="tch.share_pct" inputmode="decimal" /></UiField>
      </div>
      <template #footer><UiButton variant="primary" icon="check" :loading="busy" :disabled="!tch?.name?.trim()" @click="saveTeacher">{{ $t('احفظ') }}</UiButton></template>
    </UiModal>

    <UiDrawer :open="!!open" :title="open?.name || ''" :subtitle="open ? `${open.days_text}، ${open.starts_at}` : ''" width="640px" @close="open = null">
      <div v-if="open" class="stack">
        <UiField :label="$t('اليوم')"><UiInput v-model="rollDate" type="date" @update:model-value="loadRoll" /></UiField>
        <div class="tr-sum"><span>{{ $t('حاضر') }} <b>{{ roll.filter((r: any) => r.present_at).length }}</b></span><span>{{ $t('غايب') }} <b>{{ roll.filter((r: any) => !r.present_at).length }}</b></span></div>
        <ul class="tr-list">
          <li v-for="r in roll" :key="r.id" class="tr-row"><span class="tr-main"><strong class="sm">{{ r.name }}</strong><span class="caption t-3">{{ r.code }}</span></span>
            <span class="caption" :class="r.present_at ? 't-ok' : 't-bad'">{{ r.present_at ? $t('حاضر') : $t('غايب') }}</span>
            <UiInput v-if="grading" v-model="scores[r.id]" class="tr-input-num" inputmode="decimal" :aria-label="$t('درجة {0}', [r.name])" /></li>
        </ul>
        <template v-if="can('tutor.grades')">
          <UiButton v-if="!grading" variant="outline" icon="edit" @click="grading = true">{{ $t('سجّل درجات امتحان') }}</UiButton>
          <template v-else>
            <div class="tr-grid2">
              <UiField :label="$t('الامتحان')"><UiInput v-model="exam.title" :placeholder="$t('امتحان الشهر')" /></UiField>
              <UiField :label="$t('من كام')"><UiInput v-model="exam.out_of" inputmode="decimal" /></UiField>
            </div>
            <UiSwitch v-model="exam.notify" :label="$t('ابعت الدرجة لولي الأمر على واتساب')" />
            <UiButton variant="primary" icon="check" :loading="busy" :disabled="!exam.title.trim() || !Number(exam.out_of)" @click="saveGrades">{{ $t('احفظ الدرجات') }}</UiButton>
          </template>
        </template>
      </div>
    </UiDrawer>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiButton, UiDrawer, UiField, UiInput, UiModal, UiSelect, UiSkeleton, UiSwitch, fmtMoney, fmtNum, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { toNum } from '../contractors';
import '../bookings.css';
import '../nursery.css';
import '../trades.css';

/** Groups and teachers; a group's attendance by day and its test marks. */
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const d = ref<any>(null); const busy = ref(false);
async function load() { try { d.value = await api.get('/api/v1/tutoring/groups'); } catch (e) { toast.error(errText(e)); } }
const grp = ref<any>(null); const tch = ref<any>(null);
function editGroup(g: any) { grp.value = g ? { ...g, monthly_fee: String(g.monthly_fee), capacity: g.capacity ? String(g.capacity) : '', minutes: String(g.minutes), days: [...g.days] } : { id: null, name: '', subject: '', grade: '', teacher_id: null, room: '', days: [], starts_at: '16:00', minutes: '120', monthly_fee: '', capacity: '' }; }
function toggleDay(i: number) { const ds = grp.value.days; const k = ds.indexOf(i); if (k >= 0) ds.splice(k, 1); else ds.push(i); }
async function saveGroup() {
  busy.value = true;
  const g = grp.value; const daysText = g.days.slice().sort().map((i: number) => d.value.days[i]).join(' و');
  const body = { name: g.name.trim() || `${g.subject.trim()} ${g.grade.trim()} — ${daysText} ${g.starts_at}`, subject: g.subject.trim(), grade: g.grade.trim(), teacher_id: g.teacher_id || null, room: g.room || null,
    days: g.days, starts_at: String(g.starts_at).slice(0, 5), minutes: Math.round(toNum(g.minutes)) || 120, monthly_fee: toNum(g.monthly_fee), capacity: Math.round(toNum(g.capacity)) || null };
  try { if (g.id) await api.put(`/api/v1/tutoring/groups/${g.id}`, body); else await api.post('/api/v1/tutoring/groups', body); toast.success(t('اتحفظت')); grp.value = null; await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
function editTeacher(x: any) { tch.value = x ? { ...x, share_pct: String(x.share_pct) } : { id: null, name: '', subject: '', phone: '', share_pct: '70' }; }
async function saveTeacher() {
  busy.value = true;
  const body = { name: tch.value.name.trim(), subject: tch.value.subject || null, phone: tch.value.phone || null, share_pct: toNum(tch.value.share_pct) };
  try { if (tch.value.id) await api.put(`/api/v1/tutoring/teachers/${tch.value.id}`, body); else await api.post('/api/v1/tutoring/teachers', body); toast.success(t('اتحفظ')); tch.value = null; await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
const open = ref<any>(null); const roll = ref<any[]>([]); const rollDate = ref(''); const grading = ref(false); const scores = reactive<Record<string, string>>({}); const exam = reactive({ title: '', out_of: '20', notify: true });
async function openGroup(g: any) { open.value = g; grading.value = false; rollDate.value = new Date().toLocaleDateString('en-CA', { timeZone: me.value?.tenant.timezone || 'Africa/Cairo' }); await loadRoll(); }
async function loadRoll() { try { roll.value = (await api.get(`/api/v1/tutoring/groups/${open.value.id}/roll?date=${rollDate.value}`)).items; } catch (e) { toast.error(errText(e)); } }
async function saveGrades() {
  busy.value = true;
  const list = roll.value.filter((r) => String(scores[r.id] ?? '').trim() !== '').map((r) => ({ student_id: r.id, score: toNum(scores[r.id]) }));
  try { const r = await api.post('/api/v1/tutoring/grades', { group_id: open.value.id, title: exam.title.trim(), out_of: toNum(exam.out_of), notify: exam.notify, on_date: rollDate.value, scores: list }); toast.success(t('اتحفظت {0} درجة', [r.saved])); grading.value = false; for (const k of Object.keys(scores)) delete scores[k]; }
  catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
onMounted(load);
</script>
<style>
.vci-chips{display:flex;flex-wrap:wrap;gap:8px}
</style>
