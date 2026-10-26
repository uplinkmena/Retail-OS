<template>
  <div class="stack lg">
    <PageHeader :title="$t('رحلاتي')" :description="$t('الطلبات المسندة لك، العنوان بخط واضح، والفلوس اللي معاك {to_place}.')">
      <template #actions>
        <UiButton icon="refresh" :loading="loading" @click="load">{{ $t('تحديث') }}</UiButton>
      </template>
    </PageHeader>

    <div class="grid auto-3">
      <UiStat :label="$t('معاك دلوقتي')" :value="fmtMoney(cash, currency)" :tone="cash > 0 ? 'warning' : 'neutral'" :hint="$t('توريدها للكاشير آخر اليوم')" />
      <UiStat :label="$t('سلّمت النهاردة')" :value="fmtNum(today.delivered)" :hint="fmtMoney(today.value, currency)" tone="success" />
      <UiStat :label="$t('في اليد')" :value="fmtNum(items.length)" :tone="items.length ? 'primary' : 'neutral'" />
    </div>

    <section class="panel">
      <div class="panel-head">
        <h2>{{ $t('الطلبات') }}</h2>
        <UiButton v-if="cash > 0" size="sm" variant="primary" icon="cash" @click="openHandover">{{ $t('توريد الكاش') }}</UiButton>
      </div>
      <div class="panel-body flush">
        <UiSkeleton v-if="loading" :lines="6" />
        <UiEmpty v-else-if="!items.length" icon="truck" :title="$t('مفيش رحلات دلوقتي')" :text="$t('أول ما يتسند لك طلب هيظهر هنا.')" />
        <article v-for="r in items" :key="r.id" class="run">
          <header class="run-head">
            <strong class="mono ltr">{{ r.code }}</strong>
            <UiBadge :tone="r.status === 'out_for_delivery' ? 'accent' : 'primary'" dot>{{ r.status === 'out_for_delivery' ? $t('في الطريق') : $t('جاهز للاستلام من الفرع') }}</UiBadge>
            <div class="grow"></div>
            <span class="num run-money">{{ fmtMoney(r.total, currency) }}</span>
          </header>
          <div class="run-body">
            <div class="stack" style="gap:2px">
              <strong>{{ r.customer_label }}</strong>
              <a class="sm mono ltr t-brand" :href="`tel:${r.phone}`">{{ r.phone }}</a>
            </div>
            <p class="sm run-addr">{{ addressText(r.address) }}</p>
            <div class="row">
              <span class="caption t-3">{{ r.zone_name || r.branch_name }}</span>
              <span v-if="r.promised_at" class="caption" :class="late(r) ? 't-bad' : 't-3'">{{ $t('الميعاد {0}', [fmtTime(r.promised_at)]) }}</span>
              <a v-if="r.address?.location" class="caption t-brand" :href="mapLink(r.address.location)" target="_blank" rel="noopener">{{ $t('الخريطة') }}</a>
            </div>
          </div>
          <footer class="run-foot">
            <UiButton v-if="r.status === 'ready'" variant="primary" icon="truck" :loading="busy === r.id" @click="goOut(r)">{{ $t('خدته وخرجت') }}</UiButton>
            <UiButton v-else variant="primary" icon="check" :loading="busy === r.id" @click="openDeliver(r)">{{ $t('سلّمته') }}</UiButton>
          </footer>
        </article>
      </div>
    </section>

    <section class="panel">
      <div class="panel-head"><h2>{{ $t('حركة الكاش') }}</h2></div>
      <div class="panel-body flush">
        <p v-if="!entries.length" class="p-row caption t-3">{{ $t('لسه مفيش حركة.') }}</p>
        <div v-for="(e, i) in entries" :key="i" class="p-row">
          <span class="grow">
            <strong class="sm">{{ CASH_KINDS[e.kind] || e.kind }}</strong>
            <span v-if="e.order_code" class="caption t-3 mono ltr"> {{ e.order_code }}</span>
            <span v-if="e.note" class="caption t-3"> — {{ e.note }}</span><br>
            <span class="caption t-3">{{ fmtRel(e.at) }}</span>
          </span>
          <span class="num pm" :class="Number(e.amount) > 0 ? 't-ok' : 't-bad'">{{ fmtSigned(e.amount) }}</span>
          <span class="caption t-3 num">{{ fmtMoney(e.balance_after, currency) }}</span>
        </div>
      </div>
    </section>

    <UiModal :open="deliverOpen" :title="$t('تسليم الطلب')" size="sm" @close="deliverOpen = false">
      <div v-if="current" class="stack">
        <p class="sm t-2">{{ $t('المطلوب من العميل {0}', [fmtMoney(current.total, currency)]) }}</p>
        <UiField :label="$t('طريقة الدفع')" v-slot="x"><UiSelect :id="x.id" v-model="del.method" :options="methodOptions" /></UiField>
        <UiField :label="$t('المبلغ اللي استلمته')" :hint="$t('لو استلمت أكتر، الباقي بيتحسب للعميل.')" v-slot="x">
          <UiInput :id="x.id" v-model.number="del.collected" type="number" min="0" inputmode="decimal" />
        </UiField>
        <UiAlert v-if="changeDue > 0" tone="info">{{ $t('الباقي للعميل {0}', [fmtMoney(changeDue, currency)]) }}</UiAlert>
      </div>
      <template #footer>
        <UiButton variant="primary" :loading="busy === 'deliver'" :disabled="!deliverValid" @click="deliver">{{ $t('تم التسليم') }}</UiButton>
        <UiButton variant="ghost" @click="deliverOpen = false">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>

    <UiModal :open="handOpen" :title="$t('توريد الكاش')" size="sm" @close="handOpen = false">
      <div class="stack">
        <p class="sm t-2">{{ $t('معاك {0}', [fmtMoney(cash, currency)]) }}</p>
        <UiField :label="$t('المبلغ')" required v-slot="x"><UiInput :id="x.id" v-model.number="hand.amount" type="number" min="0" inputmode="decimal" /></UiField>
        <UiField v-if="registers.length" :label="$t('نقطة البيع')" :hint="$t('لازم يكون فيه وردية مفتوحة عليها عشان الفلوس تدخل الدرج.')" v-slot="x">
          <UiSelect :id="x.id" v-model="hand.register_id" :options="registerOptions" />
        </UiField>
        <UiField :label="$t('ملاحظة')" v-slot="x"><UiInput :id="x.id" v-model="hand.note" /></UiField>
      </div>
      <template #footer>
        <UiButton variant="primary" :loading="busy === 'hand'" :disabled="!(Number(hand.amount) > 0)" @click="handover">{{ $t('وريّد') }}</UiButton>
        <UiButton variant="ghost" @click="handOpen = false">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiAlert, UiBadge, UiButton, UiEmpty, UiField, UiInput, UiModal, UiSelect, UiSkeleton, UiStat, fmtMoney, fmtNum, fmtRel, fmtSigned, fmtTime, toast } from '../../ui';
import { api, errText } from '../../api';
import { me } from '../session';
import { t } from '../../i18n';

const CASH_KINDS: Record<string, string> = { collected: t('استلمت من عميل'), handed_over: t('وريّدت {to_place}'), adjustment: t('تسوية') };

const items = ref<any[]>([]); const entries = ref<any[]>([]); const registers = ref<any[]>([]);
const cash = ref(0); const today = ref({ delivered: 0, value: 0 });
const loading = ref(true); const busy = ref('');
const deliverOpen = ref(false); const handOpen = ref(false); const current = ref<any>(null);
const del = reactive<{ method: string; collected: any }>({ method: 'cash', collected: '' });
const hand = reactive<{ amount: any; register_id: string; note: string }>({ amount: '', register_id: '', note: '' });

const currency = computed(() => me.value?.tenant.currency || 'EGP');
const methodOptions = computed(() => [{ value: 'cash', label: t('كاش') }, { value: 'card', label: t('كارت') }, { value: 'wallet', label: t('محفظة') }, { value: 'transfer', label: t('تحويل') }]);
const registerOptions = computed(() => [{ value: '', label: t('من غير نقطة بيع') }, ...registers.value.map((r) => ({ value: r.id, label: r.name }))]);
const changeDue = computed(() => Math.max(0, Number(del.collected || 0) - Number(current.value?.total || 0)));
const deliverValid = computed(() => Number(del.collected) + 0.004 >= Number(current.value?.total || 0));
const late = (r: any) => new Date(r.promised_at).getTime() < Date.now();
const mapLink = (l: any) => `https://www.google.com/maps?q=${l.lat},${l.lng}`;
function addressText(a: any) {
  if (!a) return '—';
  return [a.street, a.building ? t('عمارة {0}', [a.building]) : null, a.floor ? t('الدور {0}', [a.floor]) : null, a.flat ? t('شقة {0}', [a.flat]) : null, a.landmark].filter(Boolean).join('، ');
}

async function load() {
  loading.value = true;
  try {
    const [runs, money] = await Promise.all([api.get('/api/v1/driver/runs'), api.get('/api/v1/driver/cash')]);
    items.value = runs.items; today.value = runs.today; cash.value = money.balance; entries.value = money.entries;
  } catch (e) { toast.error(errText(e)); } finally { loading.value = false; }
  try { registers.value = (await api.get('/api/v1/registers')).items || []; } catch { registers.value = []; }
}
async function goOut(r: any) {
  busy.value = r.id;
  try { await api.post(`/api/v1/driver/runs/${r.id}/out`); toast.success(t('في الطريق')); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
function openDeliver(r: any) { current.value = r; del.method = 'cash'; del.collected = Number(r.total); deliverOpen.value = true; }
async function deliver() {
  busy.value = 'deliver';
  try {
    const res = await api.post(`/api/v1/driver/runs/${current.value.id}/deliver`, { method: del.method, collected: Number(del.collected) });
    deliverOpen.value = false;
    toast.success(res.sale.change_given > 0 ? t('اتسلّم — الباقي {0}', [fmtMoney(res.sale.change_given, currency.value)]) : t('اتسلّم'));
    await load();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
function openHandover() { hand.amount = cash.value; hand.register_id = registers.value[0]?.id || ''; hand.note = ''; handOpen.value = true; }
async function handover() {
  busy.value = 'hand';
  try { await api.post('/api/v1/driver/cash/handover', { amount: Number(hand.amount), register_id: hand.register_id || null, note: hand.note.trim() || null }); handOpen.value = false; toast.success(t('اتوريّدت')); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
load();
</script>
<style>
.run{border-bottom:1px solid var(--line);padding:14px 16px;display:flex;flex-direction:column;gap:10px}
.run:last-child{border-bottom:0}
.run-head{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.run-money{font-size:17px;font-weight:700}
.run-body{display:flex;flex-direction:column;gap:6px}
.run-addr{line-height:1.7}
.run-foot{display:flex;gap:8px}
.run-foot .ui-btn{flex:1;height:46px}
</style>
