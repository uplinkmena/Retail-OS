<template>
  <div class="stack lg">
    <PageHeader :title="$t('المستعمل')" :description="$t('شراء وبيع الأجهزة المستعملة بحسابات لوحدها: أجهزتها مش في مخزن المحل، وفلوسها في خزنة المستعمل مش في درج الكاشير.')">
      <template #actions>
        <UiButton v-if="can('used.sell')" variant="secondary" icon="cart" to="/used/sell">{{ $t('بيع جهاز') }}</UiButton>
        <UiButton v-if="can('used.buy')" variant="primary" icon="plus" to="/used/buy">{{ $t('شراء جهاز') }}</UiButton>
      </template>
    </PageHeader>

    <section class="panel">
      <div class="panel-body ug-find">
        <label class="ug-scan" data-scan>
          <UiIcon name="barcode" :size="22" />
          <input ref="box" v-model="code" type="text" dir="ltr" autocomplete="off" :aria-label="$t('امسح باركود الجهاز أو الـ IMEI')" :placeholder="$t('امسح باركود الجهاز أو الـ IMEI…')" @keydown.enter.prevent="find" />
        </label>
        <UiSelect v-if="branchOptions.length > 1" v-model="branchId" :options="branchOptions" style="max-width:220px" :aria-label="$t('الفرع')" />
      </div>
    </section>

    <div class="row between">
      <UiTabs v-model="period" :tabs="periods" />
      <span class="caption t-3">{{ rangeText }}</span>
    </div>

    <UiSkeleton v-if="!d" :lines="8" />
    <template v-else>
      <div class="grid auto-4">
        <UiStat :label="$t('أجهزة في المحل')" :value="fmtNum(d.stock.count)" icon="phone" tone="primary" to="/used/devices" :hint="d.stock.value != null ? $t('تكلفتها {0}', [fmtMoney(d.stock.value, cur)]) : undefined" />
        <UiStat :label="$t('جاهز للبيع')" :value="fmtNum(d.stock.by_status.ready + d.stock.by_status.reserved)" icon="check" tone="success" to="/used/devices?status=available"
                :hint="d.stock.aging_30 ? $t('{0} منهم بقالهم أكتر من شهر', [d.stock.aging_30]) : undefined" />
        <UiStat :label="$t('تحت الفحص والصيانة')" :value="fmtNum(d.stock.by_status.purchased + d.stock.by_status.inspection + d.stock.by_status.maintenance)" icon="tool" tone="warning" to="/used/devices?status=work" />
        <UiStat :label="$t('في خزنة المستعمل')" :value="fmtMoney(d.box.cash, cur)" icon="wallet" tone="cyan" to="/used/cash" :hint="otherMoney" />
      </div>
      <div class="grid auto-4">
        <UiStat :label="$t('اشترينا')" :value="fmtMoney(d.bought.total, cur)" icon="download" :hint="$t('{0} جهاز في {1} فاتورة', [d.bought.devices, d.bought.invoices])" to="/used/invoices?kind=purchases" />
        <UiStat :label="$t('بعنا')" :value="fmtMoney(d.sold.revenue, cur)" icon="receipt" tone="primary" :hint="d.sold.returned ? $t('{0} جهاز في {1} فاتورة · {2} مرتجع', [d.sold.devices, d.sold.invoices, d.sold.returned]) : $t('{0} جهاز في {1} فاتورة', [d.sold.devices, d.sold.invoices])" to="/used/invoices" />
        <UiStat v-if="d.profit" :label="$t('الربح')" :value="fmtMoney(d.profit.net, cur)" icon="chart" :tone="d.profit.net >= 0 ? 'success' : 'danger'"
                :hint="d.profit.expenses || d.profit.losses ? $t('ربح الأجهزة {0} − مصروفات {1} − خسائر {2}', [fmtMoney(d.profit.gross, cur), fmtMoney(d.profit.expenses, cur), fmtMoney(d.profit.losses || 0, cur)]) : $t('سعر البيع − تكلفة الجهاز كلها')" />
        <UiStat :label="$t('ليك عند الناس')" :value="fmtMoney(d.books.owed_to_us, cur)" icon="users" to="/used/people?owing=they_owe"
                :hint="d.books.we_owe ? $t('وعليك للبائعين {0}', [fmtMoney(d.books.we_owe, cur)]) : undefined" />
      </div>
    </template>

    <section class="panel">
      <div class="panel-head"><h2>{{ $t('حالات الأجهزة') }}</h2><UiButton size="sm" variant="ghost" to="/used/devices">{{ $t('كل الأجهزة') }}</UiButton></div>
      <div class="panel-body row wrap">
        <RouterLink v-for="s in ACTIVE" :key="s" :to="`/used/devices?status=${s}`" class="chip ug-chip"><UiBadge :tone="UG_TONE[s]" dot>{{ UG_STATUS[s] }}</UiBadge><strong class="num">{{ d ? d.stock.by_status[s] : '…' }}</strong></RouterLink>
      </div>
    </section>
  </div>
</template>
<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiBadge, UiButton, UiIcon, UiSelect, UiSkeleton, UiStat, UiTabs, fmtMoney, fmtNum, storeDay, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { UG_METHOD, UG_STATUS, UG_TONE, useUsedBranch } from '../used';
import '../used.css';

/** The used-goods business at a glance: what is in the shop, what was bought and sold, the profit, who owes, and the box. */
const router = useRouter();
const { branchId, branchOptions, ready } = useUsedBranch();
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
const ACTIVE = ['purchased', 'inspection', 'maintenance', 'ready', 'reserved'];
const periods = [{ key: 'day', label: t('النهارده') }, { key: 'week', label: t('آخر 7 أيام') }, { key: 'month', label: t('آخر 30 يوم') }];
const period = ref('day');
const d = ref<any>(null); const code = ref(''); const box = ref<HTMLInputElement | null>(null);
const span = computed(() => { const to = storeDay(tz.value); const from = period.value === 'day' ? to : storeDay(tz.value, period.value === 'week' ? -6 : -29); return { from, to }; });
const rangeText = computed(() => (span.value.from === span.value.to ? span.value.to : `${span.value.from} ← ${span.value.to}`));
const otherMoney = computed(() => {
  const m = d.value?.box || {};
  const parts = ['transfer', 'card', 'wallet'].filter((k) => Math.abs(m[k] || 0) >= 0.01).map((k) => `${UG_METHOD[k]} ${fmtMoney(m[k], cur.value)}`);
  return parts.length ? parts.join(' · ') : undefined;
});
async function load() {
  try { d.value = await api.get('/api/v1/used/summary' + qs({ ...span.value, branch_id: branchId.value || undefined })); }
  catch (e) { toast.error(errText(e)); }
}
async function find() {
  const c = code.value.trim(); code.value = '';
  if (!c) return;
  try { const dev = await api.get('/api/v1/used/devices/find' + qs({ code: c })); router.push(`/used/devices/${dev.id}`); }
  catch { toast.error(t('مفيش جهاز مستعمل بالرقم {0}', [c])); }
}
watch([period, branchId], load);
onMounted(async () => { await ready(); await load(); nextTick(() => box.value?.focus()); });
</script>
