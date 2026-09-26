<template>
  <div class="stack lg">
    <PageHeader :title="$t('الطلب التلقائي')" :description="$t('النظام بيحسب اللي هيخلص قبل ما المورد يعرف يوصل، ويجهّز مسودة طلب لكل مورد. بيقف عند المسودة — الإرسال بيلزم بني آدم.')">
      <template #actions>
        <UiButton variant="primary" icon="plus" :loading="busy === 'draft'" :disabled="!groups.length" @click="makeDrafts">{{ $t('جهّز المسودات') }}</UiButton>
        <UiButton to="/purchases" variant="outline" icon="truck">{{ $t('طلبات الشراء') }}</UiButton>
      </template>
    </PageHeader>

    <section class="panel">
      <div class="panel-head"><h2>{{ $t('الإعدادات') }}</h2></div>
      <div class="panel-body stack">
        <UiSwitch v-model="s.enabled" :label="$t('جهّز المسودات لوحدك كل يوم')" :hint="$t('بيتعمل مرة في اليوم، وبيتخطى أي مورد عنده مسودة مفتوحة بالفعل.')" />
        <div class="form-grid">
          <UiField :label="$t('غطّي احتياج كام يوم')" :hint="$t('بيتحسب فوق مدة توريد المورد نفسه.')" v-slot="x">
            <UiInput :id="x.id" v-model.number="s.horizon_days" type="number" min="1" max="60" />
          </UiField>
          <UiField :label="$t('أقصى قيمة للطلب الواحد')" :hint="$t('صفر = مفيش حد. اللي فوق الحد بيتساب لك.')" v-slot="x">
            <UiInput :id="x.id" v-model.number="s.max_value" type="number" min="0" />
          </UiField>
        </div>
        <div class="row"><UiButton :loading="busy === 'save'" @click="save">{{ $t('حفظ') }}</UiButton></div>
      </div>
    </section>

    <UiSkeleton v-if="loading" :lines="5" />
    <UiEmpty v-else-if="!groups.length" icon="check" :title="$t('مفيش حاجة محتاجة طلب دلوقتي')"
             :text="$t('على معدل البيع الحالي، مفيش صنف هيخلص قبل ما المورد يعرف يوصل.')" />
    <section v-for="g in groups" :key="g.supplier_id" class="panel">
      <div class="panel-head">
        <h2>{{ g.supplier }}</h2>
        <span class="caption t-3">{{ $t('{0} صنف · {1}', [g.lines.length, fmtMoney(g.total, currency)]) }}</span>
      </div>
      <div class="panel-body flush">
        <div v-for="l in g.lines" :key="l.variant_id" class="p-row">
          <span class="stack grow" style="gap:0;min-width:0">
            <strong class="sm truncate">{{ l.name }}</strong>
            <span class="caption t-3">
              {{ $t('فاضل {0} يوم · بيمشي {1} في اليوم', [l.days_left, fmtNum(l.rate, 2)]) }}
              <template v-if="l.pack_size > 1"> · {{ $t('العبوة {0}', [l.pack_size]) }}</template>
            </span>
          </span>
          <span class="num sm">{{ fmtNum(l.qty, 2) }}</span>
          <span class="caption t-3 num">× {{ fmtMoney(l.unit_cost, currency) }}</span>
        </div>
      </div>
    </section>
  </div>
</template>
<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiButton, UiEmpty, UiField, UiInput, UiSkeleton, UiSwitch, fmtMoney, fmtNum, toast } from '../../ui';
import { api, errText } from '../../api';
import { me } from '../session';
import { t } from '../../i18n';

const groups = ref<any[]>([]); const loading = ref(true); const busy = ref('');
const s = reactive<any>({ enabled: false, horizon_days: 7, send: false, max_value: 0 });
const currency = computed(() => me.value?.tenant.currency || 'EGP');

async function reload() {
  loading.value = true;
  try { const r = await api.get('/api/v1/auto-purchase'); Object.assign(s, r.settings); groups.value = r.groups; }
  catch (e) { toast.error(errText(e)); } finally { loading.value = false; }
}
async function save() {
  busy.value = 'save';
  try {
    await api.put('/api/v1/auto-purchase/settings', { enabled: !!s.enabled, horizon_days: Number(s.horizon_days) || 7, send: false, max_value: Number(s.max_value) || 0 });
    toast.success(t('اتحفظ')); await reload();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function makeDrafts() {
  busy.value = 'draft';
  try {
    const r = await api.post('/api/v1/auto-purchase/draft', {});
    if (r.created.length) toast.success(t('اتعمل {0} مسودة', [r.created.length]));
    if (r.skipped.length) toast.info(r.skipped.map((x: any) => `${x.supplier}: ${x.why}`).join(' · '));
    await reload();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
reload();
</script>
