<template>
  <div class="stack lg">
    <PageHeader :title="$t('المول')" :description="$t('مول بيعرض بضاعتك جنب محلات تانية، العميل بيطلب من كذا محل في سلة واحدة، ومندوب المول بيستلم من عندك ويوصّل ويحاسبك.')" />

    <UiSkeleton v-if="loading" :lines="5" />
    <UiError v-else-if="error" @retry="load" />
    <template v-else-if="d">
      <UiEmpty v-if="!d.malls.length" icon="building" :title="$t('مفيش دعوات لسه')" :text="$t('لما إدارة مول تدعوك، الدعوة هتظهر هنا وتقبلها أو ترفضها. ماحدش يقدر يضيف محلك لمول من غير موافقتك.')" />

      <section v-for="m in d.malls" :key="m.mall_id" class="panel">
        <div class="panel-head">
          <div class="stack" style="gap:2px">
            <h2>{{ m.name }}</h2>
            <span class="caption t-3">{{ m.phone || '' }}</span>
          </div>
          <UiBadge :tone="TONE[m.status] || 'neutral'" dot>{{ STATUS[m.status] || m.status }}</UiBadge>
        </div>
        <div class="panel-body stack">
          <template v-if="m.status === 'invited'">
            <p class="sm t-2">{{ $t('المول عايز يعرض منتجاتك بأسعارك. الطلبات هتوصلك في شاشة الطلبات «من المول»، تجهّزها، والمندوب ياخدها. فلوسك بتتسجل على حساب المول ويدفعهالك.') }}</p>
            <UiField v-if="can('settings.manage')" :label="$t('الفرع اللي هيجهّز طلبات المول')" v-slot="x">
              <UiSelect :id="x.id" v-model="branch[m.mall_id]" :options="d.branches.map((b: any) => ({ value: b.id, label: b.name }))" />
            </UiField>
            <div v-if="can('settings.manage')" class="row">
              <UiButton variant="primary" icon="check" :loading="busy === m.mall_id + 'a'" :disabled="!branch[m.mall_id]" @click="accept(m)">{{ $t('اقبل وانضم') }}</UiButton>
              <UiButton variant="ghost" :loading="busy === m.mall_id + 'd'" @click="decline(m)">{{ $t('ارفض') }}</UiButton>
            </div>
          </template>
          <template v-else>
            <div class="grid auto-3">
              <UiStat :label="$t('المول مديون لك')" :value="fmtMoney(m.due, currency)" :tone="m.due > 0 ? 'warning' : 'neutral'" :hint="$t('من طلبات اتسلّمت ولسه ماتدفعتش')" />
              <UiStat :label="$t('اتسلّم لحد دلوقتي')" :value="fmtMoney(m.owed, currency)" />
              <UiStat :label="$t('اتدفع لك')" :value="fmtMoney(m.paid, currency)" tone="success" />
            </div>
            <div v-if="m.status === 'active' && can('settings.manage')" class="row between">
              <span class="caption t-3">{{ $t('بيجهّز من: {0}', [branchName(m.branch_id)]) }}</span>
              <UiButton size="sm" variant="ghost" :loading="busy === m.mall_id + 'l'" @click="leave(m)">{{ $t('اخرج من المول') }}</UiButton>
            </div>
          </template>
        </div>
      </section>

      <section v-if="d.orders.length" class="panel">
        <div class="panel-head"><h2>{{ $t('آخر طلبات المول') }}</h2></div>
        <div class="panel-body flush">
          <UiTable :columns="cols" :rows="d.orders" row-key="order_id">
            <template #cell-code="{ row }"><span class="stack" style="gap:0"><strong class="mono ltr" style="text-align:start">{{ row.order_code }}</strong><span class="caption t-3">{{ row.mall_name }} · <span class="mono ltr">{{ row.mall_code }}</span></span></span></template>
            <template #cell-status="{ row }"><UiBadge :tone="OTONE[row.status] || 'neutral'" dot>{{ OSTATUS[row.status] || row.status }}</UiBadge></template>
            <template #cell-pickup="{ row }"><span class="mono">{{ row.pickup_code || '—' }}</span></template>
            <template #cell-total="{ row }"><span class="num">{{ fmtMoney(row.total, currency) }}</span></template>
            <template #cell-when="{ row }"><span class="sm t-3">{{ fmtRel(row.placed_at) }}</span></template>
          </UiTable>
        </div>
      </section>
    </template>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiBadge, UiButton, UiEmpty, UiError, UiField, UiSelect, UiSkeleton, UiStat, UiTable, confirm, fmtMoney, fmtRel, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';

const d = ref<any>(null); const loading = ref(true); const error = ref<any>(null); const busy = ref('');
const branch = reactive<Record<string, string>>({});
const currency = computed(() => me.value?.tenant.currency || 'EGP');
const STATUS: Record<string, string> = { invited: t('دعوة جديدة'), active: t('عضو'), declined: t('رفضت'), left: t('خرجت'), removed: t('المول شالك') };
const TONE: Record<string, any> = { invited: 'info', active: 'success', declined: 'neutral', left: 'neutral', removed: 'danger' };
const OSTATUS: Record<string, string> = { placed: t('جديد'), confirmed: t('اتأكد'), preparing: t('بيتجهّز'), ready: t('جاهز للمندوب'), completed: t('اتسلّم'), cancelled: t('اتلغى') };
const OTONE: Record<string, any> = { placed: 'warning', confirmed: 'info', preparing: 'info', ready: 'primary', completed: 'success', cancelled: 'neutral' };
const cols = [
  { key: 'code', label: t('الطلب') }, { key: 'status', label: t('الحالة'), width: '140px' }, { key: 'pickup', label: t('كود الاستلام'), width: '120px' },
  { key: 'total', label: t('المبلغ'), width: '120px', num: true }, { key: 'when', label: t('من'), width: '110px' },
];
const branchName = (id: string) => d.value?.branches.find((b: any) => b.id === id)?.name || '—';

async function load() {
  error.value = null;
  try {
    d.value = await api.get('/api/v1/mall');
    for (const m of d.value.malls) if (!branch[m.mall_id]) branch[m.mall_id] = m.branch_id || d.value.branches[0]?.id || '';
  } catch (e) { error.value = e; } finally { loading.value = false; }
}
async function accept(m: any) {
  busy.value = m.mall_id + 'a';
  try { await api.post(`/api/v1/mall/${m.mall_id}/accept`, { branch_id: branch[m.mall_id] }); toast.success(t('انضميت لـ{0}', [m.name])); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function decline(m: any) {
  if (!(await confirm({ title: t('ترفض الدعوة؟'), message: t('المول يقدر يدعوك تاني بعدين.') }))) return;
  busy.value = m.mall_id + 'd';
  try { await api.post(`/api/v1/mall/${m.mall_id}/decline`, {}); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function leave(m: any) {
  if (!(await confirm({ title: t('تخرج من المول؟'), message: t('منتجاتك هتختفي من المول فورًا. الطلبات اللي اتعملت قبل كده بتكمل عادي، والمول لسه مديون لك بالمستحق.'), danger: true }))) return;
  busy.value = m.mall_id + 'l';
  try { await api.post(`/api/v1/mall/${m.mall_id}/leave`, {}); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
onMounted(load);
</script>
