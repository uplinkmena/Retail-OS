<template>
  <div class="stack lg">
    <PageHeader :title="$t('حسابات المستعمل')" :description="$t('بائعين ومشترين المستعمل بس، وقايمتهم لوحدها: مش بيتضافوا لعملاء المحل، وحسابهم هنا منفصل عن الآجل.')" />
    <section class="panel">
      <UiTabs v-model="f.owing" :tabs="tabs" />
      <div class="panel-body row wrap">
        <UiInput v-model="f.q" icon="search" :placeholder="$t('الاسم أو الموبايل أو رقم البطاقة')" style="max-width:300px" @enter="apply" />
        <UiButton icon="search" @click="apply">{{ $t('بحث') }}</UiButton>
      </div>
      <div class="panel-body flush">
        <UiTable :columns="columns" :rows="items" :loading="loading" row-key="id" clickable @row-click="(r: any) => open(r.id)">
          <template #cell-name="{ row }"><span class="stack" style="gap:0"><strong class="sm">{{ row.name }}</strong><span class="caption t-3 mono ltr" style="text-align:start">{{ row.phone || '—' }}</span></span></template>
          <template #cell-balance="{ row }"><span class="num sm" :class="row.balance > 0 ? 'ug-out' : row.balance < 0 ? 'ug-in' : 't-3'">{{ balanceText(row.balance) }}</span></template>
          <template #cell-deals="{ row }"><span class="caption t-2">{{ $t('باع لنا {0} · اشترى {1}', [row.purchases, row.sales]) }}</span></template>
          <template #empty><UiEmpty icon="users" :title="$t('مفيش حسابات هنا')" :text="$t('الحساب بيتعمل لوحده أول ما حد يبيع أو يشتري جهاز مستعمل.')" /></template>
        </UiTable>
      </div>
      <div class="panel-foot">
        <span class="caption t-3">{{ $t('{0} شخص', [total]) }}</span>
        <UiPagination :offset="offset" :limit="limit" :count="items.length" :total="total" @change="(o: number) => { offset = o; reload(); }" />
      </div>
    </section>

    <UiDrawer :open="!!acc" :title="acc?.account.name || ''" :subtitle="acc?.account.phone || ''" width="620px" @close="acc = null">
      <div v-if="acc" class="stack lg">
        <div class="ug-money"><span class="caption t-3">{{ $t('الحساب') }}</span><span class="big num" :class="acc.account.balance > 0 ? 'ug-out' : acc.account.balance < 0 ? 'ug-in' : ''">{{ balanceText(acc.account.balance) }}</span>
          <span v-if="acc.account.national_id" class="caption t-3">{{ $t('رقم البطاقة') }}: <span class="mono ltr">{{ acc.account.national_id }}</span></span></div>
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('الحركات') }}</h2></div>
          <div class="panel-body flush">
            <div v-for="l in acc.ledger" :key="l.id" class="p-row">
              <span class="grow stack" style="gap:0"><span class="sm">{{ LEDGER[l.kind] || l.kind }} <span v-if="l.doc_code" class="mono ltr t-3">{{ l.doc_code }}</span></span><span class="caption t-3">{{ fmtDate(l.created_at, true) }} · {{ l.by_label }}</span></span>
              <span class="stack" style="gap:0;align-items:flex-end"><strong class="num sm">{{ fmtSigned(l.amount) }}</strong><span class="caption t-3 num">{{ balanceText(l.balance_after) }}</span></span>
            </div>
            <UiEmpty v-if="!acc.ledger.length" icon="hash" :title="$t('مفيش حركات')" :text="$t('الفواتير اللي اتدفعت كلها مابتسيبش حاجة على الحساب.')" />
          </div>
        </section>
        <section v-if="acc.purchases.length || acc.sales.length" class="panel">
          <div class="panel-head"><h2>{{ $t('الفواتير') }}</h2></div>
          <div class="panel-body flush">
            <RouterLink v-for="p in acc.purchases" :key="p.id" :to="`/used/print/purchase/${p.id}`" class="p-row"><span class="grow sm">{{ $t('باع لنا') }} · <span class="mono ltr">{{ p.code }}</span><span v-if="p.status === 'cancelled'" class="t-3"> · {{ $t('ملغية') }}</span></span><span class="num sm">{{ fmtDec(p.total) }}</span></RouterLink>
            <RouterLink v-for="s in acc.sales" :key="s.id" :to="`/used/print/sale/${s.id}`" class="p-row"><span class="grow sm">{{ $t('اشترى مننا') }} · <span class="mono ltr">{{ s.code }}</span><span v-if="s.status === 'cancelled'" class="t-3"> · {{ $t('ملغية') }}</span></span><span class="num sm">{{ fmtDec(s.total) }}</span></RouterLink>
          </div>
        </section>
      </div>
      <template v-if="acc && can('used.cash')" #footer>
        <UiButton v-if="acc.account.balance > 0" variant="primary" icon="download" @click="settle('collect')">{{ $t('حصّل منه') }}</UiButton>
        <UiButton v-if="acc.account.balance < 0" variant="primary" icon="upload" @click="settle('pay')">{{ $t('ادفعله') }}</UiButton>
      </template>
    </UiDrawer>
  </div>
</template>
<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiButton, UiDrawer, UiEmpty, UiInput, UiPagination, UiTable, UiTabs, fmtDate, fmtDec, fmtMoney, fmtSigned, prompt, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { can, me } from '../session';
import { useQueryState } from '../../shell/useQuery';
import { t } from '../../i18n';
import { useUsedBranch } from '../used';
import '../used.css';

/** People's used-goods accounts: who still owes for a device, and which seller the shop still owes. */
const { branchId, ready } = useUsedBranch();
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const f = useQueryState({ owing: '', q: '' });
const items = ref<any[]>([]); const total = ref(0); const loading = ref(true); const acc = ref<any>(null);
const limit = 50; const offset = ref(0);
const tabs = [{ key: '', label: t('الكل') }, { key: 'they_owe', label: t('عليهم فلوس') }, { key: 'we_owe', label: t('ليهم فلوس') }];
const LEDGER: Record<string, string> = { purchase: t('باقي ثمن جهاز اشتريناه'), sale: t('باقي ثمن جهاز اشتراه'), collect: t('دفع اللي عليه'), pay: t('خد اللي ليه'), reversal: t('إلغاء فاتورة'), opening: t('رصيد قديم') };
const columns = computed(() => [{ key: 'name', label: t('الاسم') }, { key: 'deals', label: t('التعامل'), width: '180px' }, { key: 'balance', label: t('الحساب'), num: true, align: 'end' as const, width: '170px' }]);
const balanceText = (b: number) => (b > 0 ? t('عليه {0}', [fmtMoney(b, cur.value)]) : b < 0 ? t('ليه {0}', [fmtMoney(-b, cur.value)]) : t('خالص'));
async function reload() {
  loading.value = true;
  try { const r = await api.get('/api/v1/used/people' + qs({ owing: f.value.owing || undefined, q: f.value.q || undefined, limit, offset: offset.value })); items.value = r.items; total.value = r.total; }
  catch (e) { toast.error(errText(e)); } finally { loading.value = false; }
}
function apply() { offset.value = 0; reload(); }
async function open(id: string) { if (!id) return; try { acc.value = await api.get(`/api/v1/used/accounts/${id}`); } catch (e) { toast.error(errText(e)); } }
async function settle(way: 'collect' | 'pay') {
  const owed = Math.abs(acc.value.account.balance);
  const v = await prompt({ title: way === 'collect' ? t('تحصيل من {0}', [acc.value.account.name]) : t('دفع لـ {0}', [acc.value.account.name]), label: t('المبلغ (الحساب {0})', [fmtMoney(owed, cur.value)]), placeholder: String(owed), confirmLabel: way === 'collect' ? t('حصّل') : t('ادفع') });
  if (v === null) return;
  const amount = v.trim() === '' ? owed : Number(v.replace(/[٠-٩]/g, (x) => String(x.charCodeAt(0) - 0x0660)).replace(/,/g, ''));
  if (!(amount > 0)) return toast.error(t('اكتب المبلغ'));
  try {
    await ready();
    await api.post(`/api/v1/used/accounts/${acc.value.account.id}/${way}`, { branch_id: branchId.value, amount, method: 'cash' });
    toast.success(t('اتسجل في خزنة المستعمل')); await open(acc.value.account.id); await reload();
  } catch (e) { toast.error(errText(e)); }
}
watch(() => f.value.owing, apply);
reload();
</script>
