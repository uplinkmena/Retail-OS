<template>
  <div class="stack lg">
    <PageHeader :title="$t('البصمات')" :description="$t('كل حضور وانصراف بالصورة اللي اتاخدت ساعتها، ومنين اتسجّل.')">
      <template #actions><UiButton v-if="can('hr.attendance')" variant="secondary" icon="edit" @click="openTyped">{{ $t('سجّل بصمة ناقصة') }}</UiButton></template>
    </PageHeader>
    <section class="panel">
      <div class="panel-body row wrap">
        <UiInput v-model="day" type="date" style="max-width:180px" :aria-label="$t('اليوم')" />
        <UiSelect v-model="who" :options="[{ value: '', label: $t('كل الموظفين') }, ...people]" style="max-width:220px" :aria-label="$t('الموظف')" />
        <UiSwitch v-model="flagged" :label="$t('اللي محتاج مراجعة بس')" />
        <UiSwitch v-model="voided" :label="$t('الملغية')" />
      </div>
      <div class="panel-body flush">
        <div v-for="p in items" :key="p.id" class="p-row hr-prow" :class="{ 'is-void': p.voided_at }">
          <button v-if="p.photo" type="button" class="hr-photo" :aria-label="$t('صورة بصمة {0}', [p.name])" @click="view = p"><img :src="p.photo.sm" alt="" loading="lazy" /></button>
          <span v-else class="hr-photo hr-nophoto" :title="$t('من غير صورة')"><UiIcon name="camera" :size="18" /></span>
          <span class="grow stack" style="gap:2px">
            <span class="row wrap" style="gap:6px"><RouterLink :to="`/hr/staff/${p.employee_id}`"><strong class="sm">{{ p.name }}</strong></RouterLink>
              <UiBadge :tone="p.kind === 'in' ? 'success' : 'neutral'">{{ p.kind === 'in' ? $t('حضور') : $t('انصراف') }}</UiBadge>
              <UiBadge v-if="p.flag" tone="warning">{{ FLAG[p.flag] || p.flag }}</UiBadge>
              <UiBadge v-if="p.voided_at" tone="danger">{{ $t('اتلغت: {0}', [p.void_reason]) }}</UiBadge></span>
            <span class="caption t-3"><UiIcon :name="SOURCE_ICON[p.source] || 'clock'" :size="12" /> {{ SOURCE[p.source] }}{{ p.network ? ` · ${NETWORK[p.network]}` : '' }}{{ p.distance_m != null ? ` · ${$t('{0} متر', [p.distance_m])}` : '' }}{{ p.note ? ` · ${p.note}` : '' }}{{ p.by_label && p.source === 'manual' ? ` · ${p.by_label}` : '' }}</span>
          </span>
          <strong class="num">{{ fmtTime(p.at) }}</strong>
          <UiButton v-if="can('hr.attendance') && !p.voided_at" size="sm" variant="ghost" icon="ban" :aria-label="$t('الغي البصمة')" @click="voidIt(p)" />
        </div>
        <UiEmpty v-if="!loading && !items.length" icon="clock" :title="$t('مفيش بصمات في اليوم ده')" />
      </div>
    </section>

    <UiModal :open="!!view" :title="view ? `${view.name} · ${view.kind === 'in' ? $t('حضور') : $t('انصراف')} ${fmtTime(view.at)}` : ''" @close="view = null">
      <img v-if="view?.photo" class="hr-big" :src="view.photo.md" :alt="$t('صورة البصمة')" />
    </UiModal>
    <UiModal :open="typedOpen" :title="$t('بصمة ناقصة')" size="sm" @close="typedOpen = false">
      <div class="stack">
        <UiField :label="$t('الموظف')" required v-slot="x"><UiSelect :id="x.id" v-model="typed.employee_id" :options="people" /></UiField>
        <div class="form-grid">
          <UiField :label="$t('اليوم والساعة')" required v-slot="x"><UiInput :id="x.id" v-model="typed.local" type="datetime-local" /></UiField>
          <UiField :label="$t('النوع')" v-slot="x"><UiSelect :id="x.id" v-model="typed.kind" :options="[{ value: 'in', label: $t('حضور') }, { value: 'out', label: $t('انصراف') }]" /></UiField>
        </div>
        <UiField :label="$t('السبب')" required v-slot="x"><UiInput :id="x.id" v-model="typed.note" :placeholder="$t('نسي يبصم انصراف …')" /></UiField>
      </div>
      <template #footer>
        <UiButton variant="primary" icon="check" :loading="busy" :disabled="!typed.employee_id || !typed.local || typed.note.trim().length < 3" @click="saveTyped">{{ $t('سجّل') }}</UiButton>
        <UiButton variant="ghost" @click="typedOpen = false">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiBadge, UiButton, UiEmpty, UiField, UiIcon, UiInput, UiModal, UiSelect, UiSwitch, fmtTime, prompt, storeDay, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { FLAG, NETWORK, SOURCE, SOURCE_ICON } from '../hr';
import '../hr.css';
import '../used.css';

/** Every punch of a day with the photo taken at that moment; what wants a look (no photo, typed by hand) and what was voided. */
const route = useRoute();
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
const day = ref(storeDay(tz.value)); const who = ref(''); const flagged = ref(!!route.query.flagged); const voided = ref(false);
const items = ref<any[]>([]); const loading = ref(false); const view = ref<any>(null); const busy = ref(false);
const people = ref<{ value: string; label: string }[]>([]);
async function load() {
  loading.value = true;
  try { items.value = (await api.get('/api/v1/hr/punches' + qs({ day: day.value, employee_id: who.value || undefined, flagged: flagged.value || undefined, voided: voided.value || undefined, limit: 200 }))).items; }
  catch (e) { toast.error(errText(e)); } finally { loading.value = false; }
}
async function voidIt(p: any) {
  const reason = await prompt({ title: t('الغي البصمة؟'), message: t('البصمة هتفضل في السجل متعلّمة إنها اتلغت.'), label: t('السبب'), confirmLabel: t('الغيها'), danger: true });
  if (!reason || reason.trim().length < 3) return;
  try { await api.post(`/api/v1/hr/punches/${p.id}/void`, { reason: reason.trim() }); toast.success(t('البصمة اتلغت')); await load(); } catch (e) { toast.error(errText(e)); }
}
const typedOpen = ref(false); const typed = reactive({ employee_id: '', local: '', kind: 'in', note: '' });
function openTyped() { Object.assign(typed, { employee_id: who.value || '', local: `${day.value}T09:00`, kind: 'in', note: '' }); typedOpen.value = true; }
async function saveTyped() {
  busy.value = true;
  try { await api.post('/api/v1/hr/punches', { employee_id: typed.employee_id, local: typed.local.slice(0, 16), kind: typed.kind, note: typed.note.trim() }); typedOpen.value = false; toast.success(t('البصمة اتسجلت')); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
watch([day, who, flagged, voided], load);
onMounted(async () => {
  await load();
  try { people.value = (await api.get('/api/v1/hr/employees' + qs({ limit: 200 }))).items.map((e: any) => ({ value: e.id, label: e.name })); } catch { /* the list still works */ }
});
</script>
<style>
.hr-prow{align-items:center;gap:12px}
.hr-prow.is-void{opacity:.6}
.hr-nophoto{display:grid;place-items:center;color:var(--ink-3);background:var(--tile-2);cursor:default}
</style>
