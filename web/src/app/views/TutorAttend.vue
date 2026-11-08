<template>
  <div class="stack lg">
    <PageHeader :title="$t('الحضور بالكارنيه')" :description="$t('امسح كارنيه الطالب أو اكتب الكود. البرنامج بيعرف مجموعته اللي شغالة دلوقتي ويسجّله حاضر مرة واحدة.')" />
    <section class="panel ta-scan">
      <div class="panel-body stack">
        <div class="row" style="gap:10px;flex-wrap:wrap">
          <input ref="box" v-model="code" class="ta-input" dir="ltr" :placeholder="$t('ST-00042')" :aria-label="$t('كود الطالب')" autocomplete="off" @keydown.enter.prevent="doScan" />
          <UiButton variant="primary" icon="check" :loading="busy" @click="doScan">{{ $t('سجّل') }}</UiButton>
        </div>
        <UiField :label="$t('المجموعة')" :hint="$t('سيبها «تلقائي» والبرنامج يختار المجموعة اللي معادها دلوقتي')"><UiSelect v-model="groupId" :options="[{ value: null, label: $t('تلقائي') }, ...groups.map((g: any) => ({ value: g.id, label: `${g.starts_at} — ${g.name}` }))]" @update:model-value="loadRoll" /></UiField>
        <div v-if="last" class="ta-result" :class="last.paid ? 'ok' : 'warn'" role="status" aria-live="polite">
          <strong class="ta-name">{{ last.student.name }}</strong>
          <span>{{ last.group.name }}</span>
          <span class="caption">{{ last.already ? $t('اتسجل حاضر قبل كده') : $t('اتسجل حاضر') }}</span>
          <UiBadge :tone="last.paid ? 'success' : 'warning'" dot>{{ last.paid ? $t('اشتراك الشهر مدفوع') : $t('اشتراك الشهر لسه مادفعش') }}</UiBadge>
        </div>
        <UiAlert v-if="err" tone="danger">{{ err }}</UiAlert>
      </div>
    </section>
    <section v-if="rollGroup" class="panel">
      <div class="panel-head"><h2>{{ rollGroup.name }}</h2>
        <span class="caption t-2">{{ $t('{0} حاضر من {1}', [roll.filter((r: any) => r.present_at).length, roll.length]) }}</span>
        <UiButton v-if="can('tutor.attend')" size="sm" variant="outline" icon="whatsapp" :loading="busy" @click="sendAbsent">{{ $t('ابعت الغياب لأولياء الأمور') }}</UiButton></div>
      <div class="panel-body flush">
        <ul class="tr-list">
          <li v-for="r in roll" :key="r.id" class="tr-row">
            <span class="tr-main"><strong class="sm">{{ r.name }}</strong><span class="caption t-3">{{ r.code }}<template v-if="r.present_at">، {{ fmtTime(r.present_at) }}{{ r.how === 'hand' ? '، ' + $t('بالإيد') : '' }}</template></span></span>
            <UiSwitch :model-value="!!r.present_at" :label="r.present_at ? $t('حاضر') : $t('غايب')" @update:model-value="(v: boolean) => mark(r, v)" />
          </li>
        </ul>
      </div>
    </section>
  </div>
</template>
<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiAlert, UiBadge, UiButton, UiField, UiSelect, UiSwitch, fmtTime, toast } from '../../ui';
import { api, errText } from '../../api';
import { can } from '../session';
import { t } from '../../i18n';
import '../nursery.css';
import '../trades.css';

/** The door: a card scanned (or a code typed) marks the student present in the group meeting now; the group's list to fix by hand; absences to the parents. */
const route = useRoute();
const box = ref<HTMLInputElement | null>(null); const code = ref(''); const busy = ref(false); const last = ref<any>(null); const err = ref('');
const groups = ref<any[]>([]); const groupId = ref<string | null>(null); const today = ref(''); const roll = ref<any[]>([]); const rollId = ref<string | null>(null);
const rollGroup = computed(() => groups.value.find((g) => g.id === rollId.value) || null);
async function doScan() {
  const c = code.value.trim(); if (!c) return;
  busy.value = true; err.value = '';
  try { last.value = await api.post('/api/v1/tutoring/scan', { code: c, group_id: groupId.value }); rollId.value = last.value.group.id; await loadRoll(); }
  catch (e) { err.value = errText(e); last.value = null; }
  finally { busy.value = false; code.value = ''; await nextTick(); box.value?.focus(); }
}
async function loadRoll() {
  const id = groupId.value || rollId.value; if (!id) return; rollId.value = id;
  try { const r = await api.get(`/api/v1/tutoring/groups/${id}/roll`); roll.value = r.items; today.value = r.date; } catch (e) { toast.error(errText(e)); }
}
async function mark(r: any, present: boolean) {
  try { await api.post(`/api/v1/tutoring/groups/${rollId.value}/mark`, { student_id: r.id, date: today.value, present }); await loadRoll(); } catch (e) { toast.error(errText(e)); }
}
async function sendAbsent() {
  busy.value = true;
  try { const r = await api.post(`/api/v1/tutoring/groups/${rollId.value}/absent`, { date: today.value }); toast.success(r.no_phone ? t('اتبعت لـ{0}، و{1} مالهمش موبايل', [r.queued, r.no_phone]) : t('اتبعت لـ{0} ولي أمر', [r.queued])); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
onMounted(async () => {
  try { const d = await api.get('/api/v1/tutoring/today'); groups.value = d.groups; today.value = d.today; } catch { groups.value = []; }
  if (route.query.group) { groupId.value = String(route.query.group); await loadRoll(); }
  box.value?.focus();
});
</script>
<style>
.ta-input{flex:1 1 260px;height:64px;font:700 28px var(--mono, monospace);text-align:center;letter-spacing:.06em;border:2px solid var(--brand);border-radius:var(--r-3);background:var(--tile);color:var(--ink)}
.ta-input:focus{outline:3px solid color-mix(in srgb,var(--brand) 40%,transparent);outline-offset:2px}
.ta-result{display:flex;flex-direction:column;gap:4px;padding:16px 18px;border-radius:var(--r-3);border:2px solid var(--ok);background:color-mix(in srgb,var(--ok) 8%,var(--tile))}
.ta-result.warn{border-color:var(--warn);background:color-mix(in srgb,var(--warn) 9%,var(--tile))}
.ta-name{font-size:var(--fs-h2)}
</style>
