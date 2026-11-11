<template>
  <div class="stack lg">
    <PageHeader :title="$t('الروشتات')" :description="$t('كل روشتة بصورتها والأدوية اللي فيها. المزمن بيرجع كل شهر في ميعاده بتذكير على واتساب.')" :crumbs="[{ label: $t('الصيدلية'), to: '/' }]">
      <template #actions><UiButton v-if="can('pharmacy.dispense')" variant="primary" icon="plus" to="/pharmacy/rx/new">{{ $t('روشتة جديدة') }}</UiButton></template>
    </PageHeader>
    <div class="row" style="gap:12px;flex-wrap:wrap;align-items:center">
      <UiTabs v-model="kind" :tabs="[{ key: 'all', label: $t('الكل') }, { key: 'chronic', label: $t('مزمن') }, { key: 'open', label: $t('مفتوحة') }, { key: 'stopped', label: $t('متوقفة') }]" />
      <UiInput v-model="q" icon="search" class="grow" style="min-width:220px" :placeholder="$t('دوّر باسم المريض أو الموبايل أو الدكتور أو الرقم')" @update:model-value="reload" />
    </div>
    <section class="panel">
      <div class="panel-body flush">
        <UiSkeleton v-if="!list" :lines="6" />
        <UiEmpty v-else-if="!list.length" icon="note" :title="$t('مفيش روشتات هنا')" :text="$t('صوّر الروشتة واكتب أدويتها مرة واحدة. المزمن بيتصرف كل شهر من غير ما تكتبه تاني.')">
          <UiButton v-if="can('pharmacy.dispense')" variant="primary" icon="plus" to="/pharmacy/rx/new">{{ $t('روشتة جديدة') }}</UiButton>
        </UiEmpty>
        <RouterLink v-for="r in list" v-else :key="r.id" :to="`/pharmacy/rx/${r.id}`" class="tr-row link">
          <span class="tr-main">
            <strong class="sm">{{ r.patient_name }}<span v-if="r.customer_name && r.customer_name !== r.patient_name" class="t-3"> ({{ r.customer_name }})</span></strong>
            <span class="caption t-2">{{ r.items.map((i: any) => i.name).join('، ') }}</span>
            <span class="caption t-3">{{ r.code }}<template v-if="r.doctor">، {{ r.doctor }}</template><template v-if="r.last_dispensed_on">، {{ $t('آخر صرف {0}', [dayText(r.last_dispensed_on)]) }}</template></span>
          </span>
          <span v-if="r.status === 'stopped'" class="tr-chip">{{ $t('متوقفة') }}</span>
          <span v-else-if="r.chronic && r.next_refill_on" class="tr-chip" :class="r.next_refill_on <= today ? 'warn' : ''">{{ $t('الصرف الجاي {0}', [dayText(r.next_refill_on)]) }}</span>
          <span v-else-if="r.chronic" class="tr-chip">{{ $t('مزمن كل {0} يوم', [r.refill_days]) }}</span>
          <span v-else-if="r.status === 'dispensed'" class="tr-chip ok">{{ $t('اتصرفت') }}</span>
          <span v-else class="tr-chip warn">{{ $t('لسه متصرفتش') }}</span>
          <UiIcon v-if="r.media_id" name="camera" :size="16" class="t-3" :aria-label="$t('فيها صورة')" />
        </RouterLink>
      </div>
    </section>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiButton, UiEmpty, UiIcon, UiInput, UiSkeleton, UiTabs, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { can, me } from '../session';
import { dayText } from '../bookings';
import '../trades.css';

const route = useRoute();
const today = computed(() => new Date().toLocaleDateString('en-CA', { timeZone: me.value?.tenant.timezone || 'Africa/Cairo' }));
const kind = ref(String(route.query.kind || 'all')); const q = ref(''); const list = ref<any[] | null>(null);
let rt: any = null;
function reload() { clearTimeout(rt); rt = setTimeout(load, 220); }
async function load() { try { list.value = (await api.get('/api/v1/pharmacy/prescriptions' + qs({ kind: kind.value, q: q.value.trim() || undefined }))).items; } catch (e) { toast.error(errText(e)); list.value = list.value || []; } }
watch(kind, () => { list.value = null; load(); });
onMounted(load);
</script>
