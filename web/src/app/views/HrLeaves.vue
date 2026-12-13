<template>
  <div class="stack lg">
    <PageHeader :title="$t('الإجازات')" :description="$t('طلبات الموظفين من موبايلاتهم بتستنى ردك هنا. اللي بتسجّله بنفسك بيتوافق عليه على طول.')">
      <template #actions><UiButton v-if="can('hr.leaves')" variant="primary" icon="plus" @click="openNew()">{{ $t('سجّل إجازة') }}</UiButton></template>
    </PageHeader>
    <section class="panel">
      <UiTabs v-model="status" :tabs="[{ key: 'pending', label: $t('مستني الرد') }, { key: 'approved', label: $t('موافق عليها') }, { key: 'all', label: $t('الكل') }]" />
      <div class="panel-body flush">
        <div v-for="l in items" :key="l.id" class="p-row" style="align-items:center;gap:12px">
          <span class="grow stack" style="gap:2px">
            <span class="row wrap" style="gap:6px"><RouterLink :to="`/hr/staff/${l.employee_id}`"><strong class="sm">{{ l.name }}</strong></RouterLink>
              <UiBadge tone="info">{{ LEAVE_KIND[l.kind] }}</UiBadge><UiBadge :tone="LEAVE_TONE[l.status]">{{ LEAVE_STATUS[l.status] }}</UiBadge>
              <span v-if="l.asked_via === 'phone'" class="caption t-3"><UiIcon name="phone" :size="12" /> {{ $t('من موبايله') }}</span></span>
            <span class="caption t-2">{{ fmtDate(l.from_day) }}{{ l.to_day !== l.from_day ? ` – ${fmtDate(l.to_day)}` : '' }} · {{ $t('{0} يوم شغل', [l.days]) }}{{ l.reason ? ` · ${l.reason}` : '' }}</span>
            <span v-if="l.decided_label && l.status !== 'pending'" class="caption t-3">{{ l.decided_label }}{{ l.decision_note ? ` · ${l.decision_note}` : '' }}</span>
          </span>
          <span v-if="can('hr.leaves')" class="row" style="gap:6px">
            <template v-if="l.status === 'pending'">
              <UiButton size="sm" variant="primary" icon="check" @click="decide(l, true)">{{ $t('موافق') }}</UiButton>
              <UiButton size="sm" variant="ghost" icon="close" @click="decide(l, false)">{{ $t('رفض') }}</UiButton>
            </template>
            <UiButton v-else-if="l.status === 'approved'" size="sm" variant="ghost" @click="cancel(l)">{{ $t('الغيها') }}</UiButton>
          </span>
        </div>
        <UiEmpty v-if="!loading && !items.length" icon="calendar" :title="status === 'pending' ? $t('مفيش طلبات مستنية') : $t('مفيش إجازات')" />
      </div>
    </section>

    <UiModal :open="adding" :title="$t('سجّل إجازة')" size="sm" @close="adding = false">
      <div class="stack">
        <UiField :label="$t('الموظف')" required v-slot="x"><UiSelect :id="x.id" v-model="f.employee_id" :options="people" /></UiField>
        <UiField :label="$t('النوع')" v-slot="x"><UiSelect :id="x.id" v-model="f.kind" :options="options(LEAVE_KIND)" /></UiField>
        <div class="form-grid">
          <UiField :label="$t('من')" required v-slot="x"><UiInput :id="x.id" v-model="f.from" type="date" /></UiField>
          <UiField :label="$t('لحد')" required v-slot="x"><UiInput :id="x.id" v-model="f.to" type="date" /></UiField>
        </div>
        <p v-if="bal" class="caption t-3">{{ $t('رصيده السنة دي: فاضل {0} من {1} يوم', [bal.left, bal.allowed]) }}</p>
        <UiField :label="$t('السبب')" v-slot="x"><UiInput :id="x.id" v-model="f.reason" /></UiField>
        <p class="caption t-3">{{ $t('أيام الراحة والإجازات الرسمية مش بتتحسب من الرصيد.') }}</p>
      </div>
      <template #footer>
        <UiButton variant="primary" icon="check" :loading="busy" :disabled="!f.employee_id || !f.from || !f.to" @click="save">{{ $t('سجّل') }}</UiButton>
        <UiButton variant="ghost" @click="adding = false">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiBadge, UiButton, UiEmpty, UiField, UiIcon, UiInput, UiModal, UiSelect, UiTabs, fmtDate, prompt, storeDay, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { LEAVE_KIND, LEAVE_STATUS, LEAVE_TONE, options } from '../hr';
import '../hr.css';
import '../used.css';

/** Leave asked for and written: approve or refuse what came from phones, write one, cancel one. */
const route = useRoute();
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
const status = ref(String(route.query.status || 'pending')); const items = ref<any[]>([]); const loading = ref(false); const busy = ref(false);
const people = ref<{ value: string; label: string }[]>([]);
async function load() { loading.value = true; try { items.value = (await api.get('/api/v1/hr/leaves' + qs({ status: status.value, limit: 200 }))).items; } catch (e) { toast.error(errText(e)); } finally { loading.value = false; } }
async function decide(l: any, approve: boolean) {
  let note: string | null = null;
  if (!approve) { note = await prompt({ title: t('رفض الإجازة؟'), label: t('السبب (هيشوفه على موبايله)'), confirmLabel: t('ارفض'), danger: true }); if (note === null) return; }
  try { await api.post(`/api/v1/hr/leaves/${l.id}/decide`, { approve, note: note || null }); toast.success(approve ? t('اتوافق عليها') : t('اترفضت')); await load(); } catch (e) { toast.error(errText(e)); }
}
async function cancel(l: any) {
  const reason = await prompt({ title: t('الغي الإجازة؟'), message: t('أيامها هترجع لرصيده.'), label: t('السبب'), confirmLabel: t('الغيها'), danger: true });
  if (reason === null) return;
  try { await api.post(`/api/v1/hr/leaves/${l.id}/cancel`, { reason: reason || null }); await load(); } catch (e) { toast.error(errText(e)); }
}
const adding = ref(false); const f = reactive({ employee_id: '', kind: 'annual', from: '', to: '', reason: '' }); const bal = ref<any>(null);
function openNew(emp?: string) { Object.assign(f, { employee_id: emp || '', kind: 'annual', from: storeDay(tz.value), to: storeDay(tz.value), reason: '' }); adding.value = true; }
watch(() => f.employee_id, async (id) => { bal.value = null; if (id) try { bal.value = (await api.get(`/api/v1/hr/employees/${id}`)).balance; } catch { /* no balance shown */ } });
watch(() => f.from, (v) => { if (v && (!f.to || f.to < v)) f.to = v; });
async function save() {
  busy.value = true;
  try { await api.post('/api/v1/hr/leaves', { employee_id: f.employee_id, kind: f.kind, from: f.from, to: f.to, reason: f.reason || null }); adding.value = false; toast.success(t('الإجازة اتسجلت')); status.value = 'approved'; await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
watch(status, load);
onMounted(async () => {
  await load();
  try { people.value = (await api.get('/api/v1/hr/employees' + qs({ limit: 200 }))).items.map((e: any) => ({ value: e.id, label: e.name })); } catch { /* typed later */ }
  if (route.query.new && can('hr.leaves')) openNew(String(route.query.employee || ''));
});
</script>
