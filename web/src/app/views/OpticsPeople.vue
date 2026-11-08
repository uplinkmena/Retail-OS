<template>
  <div class="stack lg">
    <PageHeader :title="p ? p.profile.person : $t('مقاسات النظر')" :description="p ? `${p.profile.customer_name}، ${p.profile.customer_phone || ''}` : $t('كل شخص بكل كشف عمله. الأحدث هو اللي بتتعمل عليه النظارة، واللي قبله بيوضّح النظر اتغيّر إزاي.')"
      :crumbs="p ? [{ label: $t('مقاسات النظر'), to: '/optics/rx' }] : undefined">
      <template #actions>
        <UiButton v-if="p && can('optics.exam')" variant="outline" icon="plus" @click="examOpen = true">{{ $t('مقاس جديد') }}</UiButton>
        <UiButton v-if="can('job.manage')" variant="primary" icon="glasses" to="/optics/new">{{ $t('نظارة جديدة') }}</UiButton>
      </template>
    </PageHeader>

    <template v-if="!route.params.id">
      <UiInput v-model="q" icon="search" :placeholder="$t('دوّر باسم العميل أو الشخص أو الموبايل')" @update:model-value="debounced" />
      <section class="panel">
        <UiSkeleton v-if="!list" :lines="6" style="padding:18px" />
        <UiEmpty v-else-if="!list.length" icon="eye" :title="$t('لسه مفيش مقاسات')" :text="$t('أول نظارة تتسجل، المقاس بيتحفظ هنا للشخص ده.')" />
        <ul v-else class="tr-list">
          <li v-for="x in list" :key="x.id"><RouterLink :to="`/optics/rx/${x.id}`" class="tr-row link">
            <span class="tr-main"><strong class="sm">{{ x.person }}</strong><span class="caption t-3">{{ x.customer_name }}<template v-if="x.customer_phone">، <span dir="ltr">{{ x.customer_phone }}</span></template></span></span>
            <span class="caption t-2">{{ x.tests ? $t('{0} كشف، آخره {1}', [x.tests, fmtRel(x.last_at)]) : $t('من غير كشف') }}</span>
          </RouterLink></li>
        </ul>
      </section>
    </template>

    <template v-else>
      <UiSkeleton v-if="!p" :lines="6" />
      <template v-else>
        <section v-if="p.history[0]" class="panel">
          <div class="panel-head"><h2>{{ $t('المقاس الحالي') }}</h2><span class="caption t-2">{{ fmtDate(p.history[0].at) }}<template v-if="p.history[0].doctor">، {{ p.history[0].doctor }}</template></span></div>
          <div class="panel-body stack">
            <RxForm :model="current" disabled />
            <p v-if="diffText(p.diff)" class="sm t-warn" style="margin:0">{{ $t('اتغيّر عن الكشف اللي قبله: {0}', [diffText(p.diff)]) }}</p>
          </div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('كل الكشوفات') }}</h2></div>
          <div class="panel-body flush">
            <p v-if="!p.history.length" class="nf-none">{{ $t('لسه مفيش كشف للشخص ده.') }}</p>
            <ul class="tr-list">
              <li v-for="e in p.history" :key="e.id" class="tr-row">
                <span class="tr-main"><strong class="sm ltr-num">{{ rxText(e) }}</strong><span class="caption t-3">{{ fmtDate(e.at) }}، {{ e.source === 'doctor' ? $t('روشتة {0}', [e.doctor || $t('دكتور')]) : $t('كشف في المحل') }}، {{ e.by_label }}<template v-if="e.job_code">، {{ e.job_code }}</template></span></span>
              </li>
            </ul>
          </div>
        </section>
      </template>
    </template>

    <UiModal :open="examOpen" :title="$t('مقاس جديد لـ{0}', [p?.profile.person || ''])" size="lg" @close="examOpen = false">
      <div class="stack">
        <RxForm :model="rx" />
        <div class="tr-grid2">
          <UiField :label="$t('المقاس من')"><UiSelect v-model="src" :options="[{ value: 'shop', label: $t('كشف في المحل') }, { value: 'doctor', label: $t('روشتة دكتور') }]" /></UiField>
          <UiField v-if="src === 'doctor'" :label="$t('اسم الدكتور')"><UiInput v-model="doctor" /></UiField>
        </div>
      </div>
      <template #footer><UiButton variant="primary" icon="check" :loading="busy" @click="saveExam">{{ $t('احفظ المقاس') }}</UiButton></template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import RxForm from '../components/RxForm.vue';
import { UiButton, UiEmpty, UiField, UiInput, UiModal, UiSelect, UiSkeleton, fmtDate, fmtRel, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { can } from '../session';
import { t } from '../../i18n';
import { diffText, emptyRx, rxBody, rxText } from '../opticsRx';
import '../nursery.css';
import '../trades.css';

/** Prescriptions: everyone tested, and one person's every test. */
const route = useRoute();
const q = ref(''); const list = ref<any[] | null>(null); const p = ref<any>(null);
const current = computed(() => { const e = p.value?.history?.[0] || {}; return Object.fromEntries(Object.keys(emptyRx()).map((k) => [k, e[k] == null ? '' : String(e[k])])); });
async function loadList() { try { list.value = (await api.get('/api/v1/optics/people' + qs({ q: q.value }))).items; } catch (e) { toast.error(errText(e)); list.value = []; } }
let tm: any = null;
function debounced() { clearTimeout(tm); tm = setTimeout(loadList, 300); }
async function loadOne() { p.value = null; try { p.value = await api.get(`/api/v1/optics/people/${route.params.id}`); } catch (e) { toast.error(errText(e)); } }
const examOpen = ref(false); const busy = ref(false); const rx = reactive<any>(emptyRx()); const src = ref('shop'); const doctor = ref('');
async function saveExam() {
  busy.value = true;
  try { await api.post(`/api/v1/optics/people/${route.params.id}/exams`, { ...rxBody(rx), source: src.value, doctor: src.value === 'doctor' ? doctor.value || null : null }); toast.success(t('المقاس اتحفظ')); examOpen.value = false; Object.assign(rx, emptyRx()); await loadOne(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
watch(() => route.params.id, (id) => (id ? loadOne() : loadList()));
onMounted(() => (route.params.id ? loadOne() : loadList()));
</script>
<style>
.ltr-num{direction:ltr;unicode-bidi:plaintext;font-variant-numeric:tabular-nums}
</style>
