<template>
  <div class="stack lg">
    <PageHeader :title="$t('خزنة المستعمل')" :description="$t('فلوس المستعمل لوحدها: مش في درج الكاشير ولا في تقفيل الوردية. لو نقلت فلوس بين الخزنة والدرج، سجّلها «تحويل» عشان الاتنين يفضلوا مظبوطين.')">
      <template #actions>
        <UiSelect v-if="branchOptions.length > 1" v-model="branchId" :options="branchOptions" style="max-width:200px" :aria-label="$t('الفرع')" />
      </template>
    </PageHeader>

    <UiSkeleton v-if="!d" :lines="6" />
    <template v-else>
      <UiAlert v-if="!d.started && can('used.cash')" tone="info" :title="$t('ابدأ الخزنة')">
        {{ $t('سجّل الفلوس اللي في خزنة المستعمل دلوقتي كرصيد أول المدة، أو حوّل فلوس من درج المحل.') }}
        <div class="row" style="margin-top:10px"><UiButton variant="primary" @click="openEntry('opening')">{{ $t('رصيد أول المدة') }}</UiButton><UiButton @click="openTransfer('from_shop')">{{ $t('حوّل من درج المحل') }}</UiButton></div>
      </UiAlert>
      <div class="grid auto-4">
        <UiStat :label="$t('كاش في الخزنة')" :value="fmtMoney(d.cash, cur)" icon="cash" tone="primary" :hint="d.last_closing ? $t('آخر تقفيل {0}', [fmtDate(d.last_closing.created_at, true)]) : $t('لسه ماتقفلتش')" />
        <UiStat v-for="m in ['transfer', 'card', 'wallet']" :key="m" :label="UG_METHOD[m]" :value="fmtMoney(d.methods[m], cur)" icon="card" :hint="$t('مش في الخزنة، بيتحسب لوحده')" muted />
      </div>

      <section v-if="can('used.cash')" class="panel">
        <div class="panel-head"><h2>{{ $t('سجّل حركة') }}</h2></div>
        <div class="panel-body row wrap">
          <UiButton icon="plus" @click="openEntry('income')">{{ $t('وارد') }}</UiButton>
          <UiButton icon="minus" @click="openEntry('expense')">{{ $t('مصروف') }}</UiButton>
          <UiButton icon="download" @click="openTransfer('from_shop')">{{ $t('من درج المحل للخزنة') }}</UiButton>
          <UiButton icon="upload" @click="openTransfer('to_shop')">{{ $t('من الخزنة لدرج المحل') }}</UiButton>
          <span class="grow"></span>
          <UiButton variant="primary" icon="lock" @click="openClose">{{ $t('تقفيل اليوم') }}</UiButton>
        </div>
      </section>

      <section class="panel">
        <div class="panel-head">
          <h2>{{ $t('الحركات') }}</h2>
          <div class="row">
            <UiInput v-model="from" type="date" :aria-label="$t('من')" style="max-width:170px" />
            <UiInput v-model="to" type="date" :aria-label="$t('إلى')" style="max-width:170px" />
          </div>
        </div>
        <div class="panel-body grid auto-4">
          <div class="ug-money"><span class="caption t-3">{{ $t('كاش أول الفترة') }}</span><span class="big num">{{ fmtDec(d.period.opening) }}</span></div>
          <div class="ug-money"><span class="caption t-3">{{ $t('دخل كاش') }}</span><span class="big num ug-in">{{ fmtDec(d.period.in) }}</span></div>
          <div class="ug-money"><span class="caption t-3">{{ $t('خرج كاش') }}</span><span class="big num ug-out">{{ fmtDec(d.period.out) }}</span></div>
          <div class="ug-money"><span class="caption t-3">{{ $t('كاش آخر الفترة') }}</span><span class="big num">{{ fmtDec(d.period.closing) }}</span></div>
        </div>
        <div class="panel-body flush">
          <UiTable :columns="columns" :rows="d.items" row-key="id">
            <template #cell-created_at="{ row }"><span class="sm">{{ fmtDate(row.created_at, true) }}</span></template>
            <template #cell-kind="{ row }"><span class="stack" style="gap:0"><span class="sm">{{ UG_CASH_KIND[row.kind] || row.kind }}<template v-if="row.category"> · {{ UG_EXPENSE[row.category] || row.category }}</template></span><span class="caption t-3">{{ row.reason || row.doc_code || '' }}</span></span></template>
            <template #cell-method="{ row }"><span class="sm">{{ UG_METHOD[row.method] }}</span></template>
            <template #cell-amount="{ row }"><strong class="num sm" :class="row.amount > 0 ? 'ug-in' : 'ug-out'">{{ fmtSigned(row.amount) }}</strong></template>
            <template #cell-by_label="{ row }"><span class="sm">{{ row.by_label }}</span></template>
            <template #empty><UiEmpty icon="wallet" :title="$t('مفيش حركات في الفترة دي')" /></template>
          </UiTable>
        </div>
        <div class="panel-foot">
          <span class="caption t-3">{{ $t('{0} حركة', [d.total]) }}</span>
          <UiPagination :offset="offset" :limit="limit" :count="d.items.length" :total="d.total" @change="(o: number) => { offset = o; load(); }" />
        </div>
      </section>

      <section v-if="closings.length" class="panel">
        <div class="panel-head"><h2>{{ $t('التقفيلات') }}</h2></div>
        <div class="panel-body flush">
          <UiTable :columns="closingCols" :rows="closings" row-key="id">
            <template #cell-created_at="{ row }"><span class="sm">{{ fmtDate(row.created_at, true) }}</span></template>
            <template #cell-expected="{ row }"><span class="num sm">{{ fmtDec(row.expected) }}</span></template>
            <template #cell-counted="{ row }"><span class="num sm">{{ fmtDec(row.counted) }}</span></template>
            <template #cell-diff="{ row }"><strong class="num sm" :class="row.diff < 0 ? 'ug-out' : row.diff > 0 ? 'ug-in' : 't-3'">{{ row.diff ? fmtSigned(row.diff) : '—' }}</strong></template>
            <template #cell-by_label="{ row }"><span class="sm">{{ row.by_label }}</span><span v-if="row.note" class="caption t-3"> · {{ row.note }}</span></template>
          </UiTable>
        </div>
      </section>
    </template>

    <UiModal :open="!!entry" :title="entry ? KIND_TITLE[entry.kind] : ''" @close="entry = null">
      <div v-if="entry" class="stack">
        <UiField :label="$t('المبلغ')" required v-slot="x"><UiInput :id="x.id" v-model.number="entry.amount" type="number" min="0" inputmode="decimal" /></UiField>
        <UiField :label="$t('طريقة الدفع')" v-slot="x"><UiSelect :id="x.id" v-model="entry.method" :options="options(UG_METHOD)" /></UiField>
        <UiField v-if="entry.kind === 'expense'" :label="$t('البند')" v-slot="x"><UiSelect :id="x.id" v-model="entry.category" :options="options(UG_EXPENSE)" /></UiField>
        <UiField :label="entry.kind === 'expense' ? $t('اتصرف على إيه؟') : $t('السبب')" required v-slot="x"><UiInput :id="x.id" v-model="entry.reason" :placeholder="entry.kind === 'expense' ? $t('كهربا، مواصلات، أكياس…') : ''" /></UiField>
      </div>
      <template #footer>
        <UiButton variant="primary" :loading="busy" :disabled="!entry || !(entry.amount > 0) || (entry.reason || '').trim().length < 2" @click="saveEntry">{{ $t('سجّل') }}</UiButton>
        <UiButton variant="ghost" @click="entry = null">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>

    <UiModal :open="!!transfer" :title="transfer?.way === 'from_shop' ? $t('تحويل من درج المحل لخزنة المستعمل') : $t('تحويل من خزنة المستعمل لدرج المحل')" @close="transfer = null">
      <div v-if="transfer" class="stack">
        <UiAlert v-if="!myShift" tone="warning">{{ $t('مفيش وردية مفتوحة باسمك. التحويل بيتسجل في ورديتك عشان درج المحل يفضل مظبوط، فافتح الوردية من الكاشير الأول.') }}</UiAlert>
        <p v-else class="caption t-2">{{ $t('هيتسجل في ورديتك {0} ({1}) كـ{2}، وفي خزنة المستعمل.', [myShift.code, myShift.register_name || '', transfer.way === 'from_shop' ? $t('مسحوب') : $t('وارد')]) }}</p>
        <UiField :label="$t('المبلغ')" required v-slot="x"><UiInput :id="x.id" v-model.number="transfer.amount" type="number" min="0" inputmode="decimal" /></UiField>
        <UiField :label="$t('ملاحظة')" v-slot="x"><UiInput :id="x.id" v-model="transfer.note" /></UiField>
      </div>
      <template #footer>
        <UiButton variant="primary" :loading="busy" :disabled="!myShift || !transfer || !(transfer.amount > 0)" @click="saveTransfer">{{ $t('حوّل') }}</UiButton>
        <UiButton variant="ghost" @click="transfer = null">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>

    <UiModal :open="closeOpen" :title="$t('تقفيل خزنة المستعمل')" @close="closeOpen = false">
      <div class="stack">
        <div class="ug-line"><span>{{ $t('المفروض يكون في الخزنة') }}</span><strong class="num">{{ fmtMoney(d?.cash || 0, cur) }}</strong></div>
        <UiField :label="$t('عدّيت كام؟')" required v-slot="x"><UiInput :id="x.id" v-model.number="counted" type="number" min="0" inputmode="decimal" /></UiField>
        <div v-if="counted !== null && counted !== ''" class="ug-line total"><span>{{ diff === 0 ? $t('مظبوطة') : diff > 0 ? $t('زيادة') : $t('عجز') }}</span><span class="num" :class="diff < 0 ? 'ug-out' : diff > 0 ? 'ug-in' : ''">{{ fmtSigned(diff) }}</span></div>
        <p class="caption t-3">{{ $t('لو فيه فرق، بيتسجل «فرق تقفيل» والخزنة تبدأ بكرة من اللي عدّيته.') }}</p>
        <UiField :label="$t('ملاحظة')" v-slot="x"><UiInput :id="x.id" v-model="closeNote" /></UiField>
      </div>
      <template #footer>
        <UiButton variant="primary" :loading="busy" :disabled="counted === null || counted === '' || Number(counted) < 0" @click="saveClose">{{ $t('قفّل') }}</UiButton>
        <UiButton variant="ghost" @click="closeOpen = false">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiAlert, UiButton, UiEmpty, UiField, UiInput, UiModal, UiPagination, UiSelect, UiSkeleton, UiStat, UiTable, fmtDate, fmtDec, fmtMoney, fmtSigned, storeDay, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { UG_CASH_KIND, UG_EXPENSE, UG_METHOD, options, useUsedBranch } from '../used';
import '../used.css';

/** The used-goods box: what is in it, each movement, money by hand, transfers with a shop drawer, and the day's count. */
const { branchId, branchOptions, ready } = useUsedBranch();
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
const from = ref(storeDay(tz.value)); const to = ref(storeDay(tz.value));
const d = ref<any>(null); const closings = ref<any[]>([]); const busy = ref(false);
const limit = 50; const offset = ref(0);
const KIND_TITLE: Record<string, string> = { opening: t('رصيد أول المدة'), income: t('وارد للخزنة'), expense: t('مصروف من الخزنة') };
const columns = computed(() => [
  { key: 'created_at', label: t('الوقت'), width: '160px' }, { key: 'kind', label: t('الحركة') }, { key: 'method', label: t('الطريقة'), width: '130px' },
  { key: 'amount', label: t('المبلغ'), num: true, align: 'end' as const, width: '120px' }, { key: 'by_label', label: t('مين'), width: '120px' },
]);
const closingCols = computed(() => [
  { key: 'created_at', label: t('الوقت'), width: '170px' }, { key: 'expected', label: t('المفروض'), num: true, align: 'end' as const, width: '120px' },
  { key: 'counted', label: t('المعدود'), num: true, align: 'end' as const, width: '120px' }, { key: 'diff', label: t('الفرق'), num: true, align: 'end' as const, width: '110px' }, { key: 'by_label', label: t('مين') },
]);
async function load() {
  if (!branchId.value) return;
  try {
    d.value = await api.get('/api/v1/used/cash' + qs({ branch_id: branchId.value, from: from.value, to: to.value, limit, offset: offset.value }));
    closings.value = (await api.get('/api/v1/used/cash/closings' + qs({ branch_id: branchId.value }))).items;
  } catch (e) { toast.error(errText(e)); }
}
const entry = ref<any>(null);
function openEntry(kind: string) { entry.value = { kind, amount: null, method: 'cash', category: 'other', reason: kind === 'opening' ? t('رصيد أول المدة') : '' }; }
async function saveEntry() {
  busy.value = true;
  try { await api.post('/api/v1/used/cash', { branch_id: branchId.value, kind: entry.value.kind, amount: Number(entry.value.amount), method: entry.value.method, reason: entry.value.reason.trim(), category: entry.value.kind === 'expense' ? entry.value.category : null }); entry.value = null; toast.success(t('اتسجلت')); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
const transfer = ref<any>(null); const myShift = ref<any>(null);
async function openTransfer(way: string) {
  transfer.value = { way, amount: null, note: '' };
  try { myShift.value = (await api.get('/api/v1/used/cash/my-shift')).shift; } catch { myShift.value = null; }
}
async function saveTransfer() {
  busy.value = true;
  try { await api.post('/api/v1/used/cash/transfer', { branch_id: branchId.value, way: transfer.value.way, amount: Number(transfer.value.amount), shift_id: myShift.value.id, note: transfer.value.note || null }); transfer.value = null; toast.success(t('التحويل اتسجل في الخزنة والوردية')); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
const closeOpen = ref(false); const counted = ref<any>(null); const closeNote = ref('');
const diff = computed(() => Math.round(((Number(counted.value) || 0) - (d.value?.cash || 0)) * 100) / 100);
function openClose() { counted.value = null; closeNote.value = ''; closeOpen.value = true; }
async function saveClose() {
  busy.value = true;
  try { const r = await api.post('/api/v1/used/cash/close', { branch_id: branchId.value, counted: Number(counted.value), note: closeNote.value || null }); closeOpen.value = false;
    toast.success(r.diff ? t('اتقفلت بفرق {0}', [fmtSigned(r.diff)]) : t('اتقفلت مظبوطة')); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
watch([branchId, from, to], () => { offset.value = 0; load(); });
onMounted(async () => { await ready(); await load(); });
</script>
