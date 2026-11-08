<template>
  <div class="stack lg">
    <PageHeader :title="$t('عروض الأسعار')" :description="$t('كل عرض سعر بحالته. العرض المفتوح بيتعدّل ويتبعت ويتحوّل فاتورة بنفس سعره.')">
      <template #actions><UiButton v-if="can('quote.manage')" variant="primary" icon="plus" to="/quotes/new">{{ $t('عرض سعر جديد') }}</UiButton></template>
    </PageHeader>
    <div class="vci-chips" role="tablist">
      <button v-for="tb in TABS" :key="tb.value" type="button" role="tab" class="bk-chip" :class="{ on: tab === tb.value }" :aria-selected="tab === tb.value" @click="tab = tb.value">{{ tb.label }}</button>
    </div>
    <section class="panel">
      <UiSkeleton v-if="!items" :lines="6" style="padding:18px" />
      <UiEmpty v-else-if="!items.length" icon="file" :title="tab === 'open' ? $t('مفيش عروض مفتوحة') : $t('مفيش حاجة هنا')" />
      <ul v-else class="tr-list">
        <li v-for="q in items" :key="q.id"><RouterLink :to="`/quotes/${q.id}`" class="tr-row link">
          <span class="tr-main"><strong class="sm">{{ q.customer_label }}<template v-if="q.site_name">، {{ q.site_name }}</template></strong>
            <span class="caption t-3">{{ q.code }}، {{ fmtDate(q.created_at) }}، {{ $t('{0} صنف', [q.lines.length]) }}<template v-if="q.valid_until && ['draft','sent'].includes(q.status)">، {{ $t('ساري لحد {0}', [dayText(q.valid_until)]) }}</template></span></span>
          <UiBadge :tone="QUOTE_TONE[q.status]" dot>{{ QUOTE_STATUS()[q.status] }}</UiBadge>
          <span class="sm tr-num"><b>{{ fmtMoney(q.total, cur) }}</b></span>
        </RouterLink></li>
      </ul>
    </section>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiBadge, UiButton, UiEmpty, UiSkeleton, fmtDate, fmtMoney, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { dayText } from '../bookings';
import { QUOTE_STATUS, QUOTE_TONE } from '../contractors';
import '../bookings.css';
import '../nursery.css';
import '../trades.css';

const cur = computed(() => me.value?.tenant.currency || 'EGP');
const TABS = [{ value: 'open', label: t('المفتوحة') }, { value: 'converted', label: t('اتحوّلت فواتير') }, { value: 'cancelled', label: t('اتلغت') }];
const tab = ref('open'); const items = ref<any[] | null>(null);
async function load() { try { items.value = (await api.get(`/api/v1/contractors/quotes/list?status=${tab.value}`)).items; } catch (e) { toast.error(errText(e)); items.value = []; } }
watch(tab, () => { items.value = null; load(); });
onMounted(load);
</script>
<style>
.vci-chips{display:flex;flex-wrap:wrap;gap:8px}
</style>
