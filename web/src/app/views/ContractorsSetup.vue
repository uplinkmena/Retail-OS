<template>
  <div class="stack lg">
    <PageHeader :title="timber ? $t('إعداد الأخشاب') : $t('إعداد المعرض')" :description="$t('الأصناف الجاهزة بوحداتها. الصنف بيتباع بوحدته الأساسية أو بالعبوة: الأسمنت بالشكارة أو بالطن، السيراميك بالمتر أو بالكرتونة.')" />
    <section class="panel">
      <div class="panel-head"><h2>{{ $t('ابدأ بقايمة جاهزة') }}</h2><UiButton v-if="can('contractor.manage')" size="sm" variant="primary" icon="plus" :loading="busy" :disabled="!missing" @click="run">{{ missing ? $t('ضيف {0} صنف', [missing]) : $t('كلهم موجودين') }}</UiButton></div>
      <div class="panel-body flush">
        <UiSkeleton v-if="!s" :lines="6" style="padding:18px" />
        <div v-else class="tr-scroll"><table class="tr-table">
          <thead><tr><th>{{ $t('الصنف') }}</th><th>{{ $t('القسم') }}</th><th>{{ $t('بيتباع بـ') }}</th><th></th></tr></thead>
          <tbody><tr v-for="x in s.starter" :key="x.name">
            <td>{{ x.name }}</td><td class="t-2">{{ x.category }}</td>
            <td>{{ unitName(x.unit) }}<template v-if="x.pack">، {{ $t('و{0} = {1} {2}', [unitName(x.pack.unit), fmtNum(x.pack.factor, 2), unitName(x.unit)]) }}</template></td>
            <td><span v-if="x.have" class="tr-chip ok">{{ $t('موجود') }}</span></td>
          </tr></tbody>
        </table></div>
      </div>
    </section>
    <p class="caption t-2">{{ $t('بعد ما تضيفهم، اكتب الأسعار من صفحة الأصناف. صنف «نولون توصيل» بيتضاف للفاتورة لما العرض يكون فيه نولون.') }}</p>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiButton, UiSkeleton, fmtNum, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, hasModule } from '../session';
import { t } from '../../i18n';
import '../nursery.css';
import '../trades.css';

/** The ready list of goods with the unit each is counted in and the pack it is also sold in. */
const s = ref<any>(null); const busy = ref(false);
const timber = computed(() => hasModule('timber'));
const missing = computed(() => (s.value?.starter || []).filter((x: any) => !x.have).length);
const UNITS = (): Record<string, string> => ({ bag: t('الشكارة'), ton: t('الطن'), kg: t('الكيلو'), piece: t('القطعة'), thousand: t('الألف'), m3: t('المتر المكعب'), m2: t('المتر المربع'), carton: t('الكرتونة'), meter: t('المتر'), bar: t('العود'), roll: t('اللفة'), sheet: t('اللوح') });
const unitName = (u: string) => UNITS()[u] || u;
async function load() { try { s.value = await api.get('/api/v1/contractors/setup'); } catch (e) { toast.error(errText(e)); } }
async function run() {
  busy.value = true;
  try { const r = await api.post('/api/v1/contractors/starter'); toast.success(t('اتضاف {0} صنف', [r.products])); await load(); } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
onMounted(load);
</script>
