<template>
  <div class="stack lg">
    <PageHeader :title="$t('الشغل من غير نت')" :description="$t('كل حاجة عملتها نقطة بيع والنت فاصل، ووصلت لما رجع — برقمها ووقتها الحقيقي، عشان مفيش فاتورة بتتسجل مرتين ومفيش واحدة بتضيع.')">
      <template #actions>
        <UiButton to="/branches" variant="outline" icon="store">{{ $t('نقاط البيع') }}</UiButton>
      </template>
    </PageHeader>

    <div v-if="counts" class="grid auto-3">
      <UiStat :label="$t('اترفعت')" :value="fmtNum(counts.applied)" icon="check" tone="success" />
      <UiStat :label="$t('اترفضت')" :value="fmtNum(counts.refused)" icon="ban" :tone="counts.refused ? 'danger' : 'neutral'" />
      <UiStat :label="$t('فرق الأسعار')" :value="fmtMoney(counts.variance, currency)" icon="percent"
              :tone="Math.abs(Number(counts.variance)) > 0.004 ? 'warning' : 'neutral'"
              :hint="$t('الفرق بين اللي اتحسب على الجهاز واللي قواعد المحل كانت هتحسبه')" />
    </div>

    <section class="panel">
      <UiTabs v-model="f.status" :tabs="tabs" />
      <div class="panel-body flush">
        <UiTable :columns="columns" :rows="items" :loading="loading" row-key="id" clickable @row-click="(r: any) => (detail = r)">
          <template #cell-kind="{ row }">
            <span class="stack" style="gap:0">
              <strong class="sm">{{ KIND[row.kind] || row.kind }}</strong>
              <span class="caption t-3">{{ row.register_name || '—' }}</span>
            </span>
          </template>
          <template #cell-taken_at="{ row }">
            <span class="stack" style="gap:0">
              <span class="sm">{{ fmtDate(row.taken_at, true) }}</span>
              <span class="caption t-3">{{ $t('وصلت {0}', [fmtRel(row.received_at)]) }}</span>
            </span>
          </template>
          <template #cell-code="{ row }">
            <span v-if="row.sale_code" class="mono ltr sm">{{ row.sale_code }}</span>
            <span v-else class="t-3">—</span>
          </template>
          <template #cell-sale_total="{ row }">
            <span v-if="row.sale_total != null" class="num">{{ fmtMoney(row.sale_total, currency) }}</span>
            <span v-else class="t-3">—</span>
          </template>
          <template #cell-offline_variance="{ row }">
            <span v-if="row.offline_variance && Math.abs(Number(row.offline_variance)) > 0.004" class="num pm" :class="Number(row.offline_variance) > 0 ? 't-bad' : 't-ok'">
              {{ Number(row.offline_variance) > 0 ? '+' : '' }}{{ fmtMoney(row.offline_variance, currency) }}
            </span>
            <span v-else class="t-3">—</span>
          </template>
          <template #cell-status="{ row }">
            <UiBadge :tone="row.status === 'applied' ? 'success' : 'danger'" dot>{{ row.status === 'applied' ? $t('اترفعت') : $t('اترفضت') }}</UiBadge>
          </template>
          <template #empty>
            <UiEmpty icon="wifi" :title="$t('مفيش شغل من غير نت')" :text="$t('كل نقاط البيع كانت متصلة — وده الوضع الطبيعي.')" />
          </template>
        </UiTable>
      </div>
      <div class="panel-foot">
        <span class="caption t-3">{{ $t('{0} عملية', [total]) }}</span>
        <UiPagination :offset="offset" :limit="limit" :count="items.length" :total="total" @change="(o: number) => { offset = o; reload(); }" />
      </div>
    </section>

    <UiDrawer :open="!!detail" :title="detail ? KIND[detail.kind] || detail.kind : ''" :subtitle="detail?.sale_code || ''" width="560px" @close="detail = null">
      <div v-if="detail" class="stack lg">
        <UiBadge :tone="detail.status === 'applied' ? 'success' : 'danger'" dot>{{ detail.status === 'applied' ? $t('اترفعت') : $t('اترفضت') }}</UiBadge>
        <UiAlert v-if="detail.error" tone="danger" :title="$t('السبب')">{{ detail.error }}</UiAlert>
        <dl class="kv">
          <dt>{{ $t('نقطة البيع') }}</dt><dd>{{ detail.register_name || '—' }}</dd>
          <dt>{{ $t('الكاشير') }}</dt><dd>{{ detail.user_name || '—' }}</dd>
          <dt>{{ $t('اتعملت') }}</dt><dd>{{ fmtDate(detail.taken_at, true) }}</dd>
          <dt>{{ $t('وصلت') }}</dt><dd>{{ fmtDate(detail.received_at, true) }}</dd>
          <dt>{{ $t('رقم العملية على الجهاز') }}</dt><dd class="mono ltr caption">{{ detail.client_id }}</dd>
          <template v-if="detail.sale_total != null"><dt>{{ $t('الإجمالي') }}</dt><dd class="num">{{ fmtMoney(detail.sale_total, currency) }}</dd></template>
        </dl>
        <UiButton v-if="detail.entity_id && detail.kind === 'sale'" icon="receipt" @click="$router.push(`/sales?q=${detail.sale_code}`)">{{ $t('افتح الفاتورة') }}</UiButton>
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('اللي الجهاز بعته') }}</h2></div>
          <div class="panel-body"><pre class="json">{{ pretty(detail.payload) }}</pre></div>
        </section>
      </div>
    </UiDrawer>
  </div>
</template>
<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiAlert, UiBadge, UiButton, UiDrawer, UiEmpty, UiPagination, UiStat, UiTable, UiTabs, fmtDate, fmtMoney, fmtNum, fmtRel, toast } from '../../ui';
import { api, errText, qs as query } from '../../api';
import { me } from '../session';
import { useQueryState } from '../../shell/useQuery';
import { t } from '../../i18n';

const KIND: Record<string, string> = { sale: t('فاتورة'), shift_close: t('تقفيل وردية'), cash_move: t('حركة خزنة') };

const f = useQueryState({ status: '' });
const items = ref<any[]>([]); const total = ref(0); const counts = ref<any>(null); const loading = ref(true);
const limit = 50; const offset = ref(0);
const detail = ref<any>(null);

const currency = computed(() => me.value?.tenant.currency || 'EGP');
const tabs = computed(() => [{ key: '', label: t('الكل') }, { key: 'applied', label: t('اترفعت') }, { key: 'refused', label: t('اترفضت') }]);
const columns = computed(() => [
  { key: 'kind', label: t('العملية'), width: '170px' },
  { key: 'taken_at', label: t('الوقت'), width: '190px' },
  { key: 'code', label: t('الفاتورة'), width: '130px' },
  { key: 'sale_total', label: t('الإجمالي'), num: true, align: 'end' as const, width: '120px' },
  { key: 'offline_variance', label: t('الفرق'), num: true, align: 'end' as const, width: '110px' },
  { key: 'status', label: t('الحالة'), width: '110px' },
]);
const pretty = (v: any) => JSON.stringify(v, null, 2);

async function reload() {
  loading.value = true;
  try {
    const r = await api.get('/api/v1/pos/offline-log' + query({ status: f.value.status, limit, offset: offset.value }));
    items.value = r.items; total.value = r.total; counts.value = r.counts;
  } catch (e) { toast.error(errText(e)); } finally { loading.value = false; }
}
watch(() => f.value.status, () => { offset.value = 0; reload(); });
reload();
</script>

<style>
.json{margin:0;padding:12px;background:var(--tile-2);border:1px solid var(--line);border-radius:var(--r-2);font-family:var(--mono);font-size:12px;line-height:18px;direction:ltr;text-align:left;white-space:pre-wrap;word-break:break-word;max-height:360px;overflow:auto}
</style>
