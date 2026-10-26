<template>
  <div class="stack lg">
    <PageHeader :title="$t('مؤشر المخاطر')" :description="$t('الشاشة دي مابتقولش إن حد سرق. بتقول إن واحد مختلف عن باقي الزملاء في حاجة معينة، وبتوريك الفواتير عشان تحكم بنفسك.')">
      <template #actions>
        <UiSelect v-model="preset" :options="presets" style="max-width:170px" @update:model-value="applyPreset" />
      </template>
    </PageHeader>

    <UiAlert v-if="d && !d.comparable" tone="info" :title="$t('العدد صغير على المقارنة')">
      {{ $t('المقارنة بتبقى ليها معنى لما يبقى فيه تلات كاشيرات على الأقل شغّالين في المدة دي. الأرقام تحت للاطلاع بس، ومفيش حد اتقال عليه حاجة.') }}
    </UiAlert>

    <section class="panel">
      <div class="panel-body flush">
        <UiTable :columns="columns" :rows="d?.items || []" :loading="loading" row-key="user_id" clickable @row-click="(r: any) => open(r)">
          <template #cell-name="{ row }">
            <span class="stack" style="gap:0">
              <strong class="sm">{{ row.name }}</strong>
              <span class="caption t-3">{{ $t('{0} فاتورة · {1}', [row.invoices, fmtMoney(row.revenue, currency)]) }}</span>
            </span>
          </template>
          <template #cell-return_rate="{ row }"><span class="num" :class="flagged(row, 'return_rate') ? 't-bad' : ''">{{ row.return_rate }}%</span></template>
          <template #cell-void_rate="{ row }"><span class="num" :class="flagged(row, 'void_rate') ? 't-bad' : ''">{{ row.void_rate }}%</span></template>
          <template #cell-discount_rate="{ row }"><span class="num" :class="flagged(row, 'discount_rate') ? 't-bad' : ''">{{ row.discount_rate }}%</span></template>
          <template #cell-score="{ row }">
            <UiBadge v-if="row.score >= 40" tone="danger" dot>{{ row.score }}</UiBadge>
            <UiBadge v-else-if="row.score > 0" tone="warning" dot>{{ row.score }}</UiBadge>
            <span v-else class="t-3">—</span>
          </template>
          <template #empty><UiEmpty icon="users" :title="$t('مفيش مبيعات في المدة دي')" /></template>
        </UiTable>
      </div>
      <div v-if="d?.comparable" class="panel-foot">
        <span class="caption t-3">
          {{ $t('المعتاد هنا: مرتجعات {0}% · إلغاء {1}% · خصومات {2}%', [d.medians.return_rate, d.medians.void_rate, d.medians.discount_rate]) }}
        </span>
      </div>
    </section>

    <UiDrawer :open="!!sel" :title="sel?.name || ''" width="620px" @close="sel = null">
      <div v-if="sel" class="stack lg">
        <UiAlert v-if="!sel.flags.length" tone="success" :title="$t('مفيش حاجة خارجة عن المعتاد')">
          {{ $t('الأرقام بتاعته زي باقي الزملاء.') }}
        </UiAlert>
        <template v-else>
          <UiAlert tone="warning" :title="$t('{0} حاجة مختلفة عن باقي الزملاء', [sel.flags.length])">
            {{ $t('كل واحدة تحتها الفواتير اللي طلّعتها — افتحها قبل ما تتكلم مع حد.') }}
          </UiAlert>
          <div class="row wrap">
            <button v-for="f2 in sel.flags" :key="f2.key" type="button" class="chip" :class="{ on: flag === f2.key }" @click="loadEvidence(f2.key)">
              {{ f2.text }} — <span class="num">{{ f2.value }}%</span> <span class="caption t-3">({{ $t('الوسيط {0}%', [f2.median]) }})</span>
            </button>
          </div>
        </template>
        <section v-if="evidence.length" class="panel">
          <div class="panel-head"><h2>{{ $t('الفواتير') }}</h2></div>
          <div class="panel-body flush">
            <div v-for="s in evidence" :key="s.id" class="p-row">
              <span class="stack grow" style="gap:0;min-width:0">
                <strong class="mono ltr sm" style="text-align:start">{{ s.code }}</strong>
                <span class="caption t-3">{{ fmtDate(s.completed_at, true) }}<template v-if="s.discount_reason"> · {{ s.discount_reason }}</template><template v-if="s.void_reason"> · {{ s.void_reason }}</template></span>
              </span>
              <span class="num sm">{{ fmtMoney(s.total, currency) }}</span>
            </div>
          </div>
        </section>
      </div>
    </UiDrawer>
  </div>
</template>
<script setup lang="ts">
import { computed, ref } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiAlert, UiBadge, UiDrawer, UiEmpty, UiSelect, UiTable, fmtDate, fmtMoney, toast } from '../../ui';
import { api, errText, qs as query } from '../../api';
import { me } from '../session';
import { t } from '../../i18n';

// the shop's own calendar: a window built from the browser's date misses tonight's invoices entirely
const zone = () => me.value?.tenant?.timezone || 'Africa/Cairo';
const iso = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: zone() });
const from = ref(''); const to = ref('');
const preset = ref('30');
const d = ref<any>(null); const loading = ref(true);
const sel = ref<any>(null); const evidence = ref<any[]>([]); const flag = ref('');

const currency = computed(() => me.value?.tenant.currency || 'EGP');
const presets = computed(() => [{ value: '7', label: t('آخر 7 أيام') }, { value: '30', label: t('آخر 30 يوم') }, { value: '90', label: t('آخر 90 يوم') }]);
const columns = computed(() => [
  { key: 'name', label: t('الموظف') },
  { key: 'return_rate', label: t('مرتجعات'), num: true, align: 'end' as const, width: '110px' },
  { key: 'void_rate', label: t('إلغاء'), num: true, align: 'end' as const, width: '100px' },
  { key: 'discount_rate', label: t('خصومات'), num: true, align: 'end' as const, width: '110px' },
  { key: 'score', label: t('المؤشر'), width: '100px' },
]);
const flagged = (row: any, key: string) => (row.flags || []).some((f2: any) => f2.key === key);

function applyPreset(v: string) {
  from.value = iso(new Date(Date.now() - Number(v) * 86400000));
  to.value = iso(new Date());
  reload();
}
async function reload() {
  loading.value = true;
  try {
    d.value = await api.get('/api/v1/risk' + query({ from: from.value || undefined, to: to.value || undefined }));
    if (!from.value) { from.value = iso(new Date(Date.now() - 29 * 86400000)); to.value = iso(new Date()); }
  }
  catch (e) { toast.error(errText(e)); } finally { loading.value = false; }
}
async function open(r: any) {
  sel.value = r; evidence.value = []; flag.value = '';
  if (r.flags?.length) await loadEvidence(r.flags[0].key);
}
async function loadEvidence(key: string) {
  flag.value = key;
  try { evidence.value = (await api.get(`/api/v1/risk/${sel.value.user_id}/evidence` + query({ from: from.value, to: to.value, flag: key }))).items; }
  catch (e) { toast.error(errText(e)); }
}
reload();
</script>
