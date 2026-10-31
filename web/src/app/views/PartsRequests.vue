<template>
  <div class="stack lg">
    <PageHeader :title="$t('طلبات القطع')" :description="$t('القطع اللي العملاء سألوا عليها ومش عندك: اطلبها من المورد، ولما توصل العميل يجيله واتساب.')">
      <template #actions><UiButton variant="primary" icon="plus" @click="newOpen = true">{{ $t('طلب جديد') }}</UiButton></template>
    </PageHeader>
    <div class="vci-chips" role="tablist">
      <button v-for="tb in TABS" :key="tb.value" type="button" role="tab" class="bk-chip" :class="{ on: tab === tb.value }" :aria-selected="tab === tb.value" @click="tab = tb.value">{{ tb.label }}</button>
    </div>
    <section class="panel">
      <UiSkeleton v-if="!items" :lines="6" style="padding:18px" />
      <UiEmpty v-else-if="!items.length" icon="truck" :title="tab === 'open' ? $t('مفيش طلبات مفتوحة') : $t('مفيش حاجة هنا')" :text="tab === 'open' ? $t('لما عميل يسأل على قطعة مش عندك، سجّلها عشان ماتضيعش عليك البيعة.') : ''">
        <UiButton v-if="tab === 'open'" variant="primary" icon="plus" @click="newOpen = true">{{ $t('طلب جديد') }}</UiButton>
      </UiEmpty>
      <ul v-else class="blx">
        <li v-for="r in items" :key="r.id" class="pr-row" :class="r.status">
          <div class="pr-main">
            <div class="row" style="gap:8px;flex-wrap:wrap"><strong>{{ r.part_text }}</strong><span v-if="r.qty !== 1" class="caption t-2">× {{ fmtNum(r.qty) }}</span><span v-if="r.number" class="pf-no" dir="ltr">{{ r.number }}</span></div>
            <span class="caption t-2">{{ r.customer_label }}<template v-if="r.phone">، <span dir="ltr">{{ r.phone }}</span></template><template v-if="r.vehicle_label">، {{ r.vehicle_label }}</template></span>
            <span class="caption t-3">{{ r.code }}، {{ stamp(r.created_at) }}<template v-if="r.source === 'online'">، {{ $t('من التطبيق') }}</template><template v-if="r.item_name">، {{ $t('القطعة: {0}', [r.item_name]) }}</template><template v-if="r.notes">، {{ r.notes }}</template></span>
            <span v-if="r.status === 'arrived'" class="caption" :class="r.notified_at ? 't-ok' : 't-warn'">{{ r.notified_at ? $t('العميل عرف على واتساب') : $t('الواتساب ماوصلش — كلّمه') }}</span>
          </div>
          <UiBadge :tone="REQ_TONE[r.status]" dot>{{ REQ_STATUS()[r.status] }}</UiBadge>
          <span class="pr-act">
            <UiButton v-if="r.status === 'open'" size="sm" variant="outline" :loading="busy === r.id" @click="move(r, 'ordered')">{{ $t('اتطلبت من المورد') }}</UiButton>
            <UiButton v-if="r.status === 'open' || r.status === 'ordered'" size="sm" :variant="r.status === 'ordered' ? 'primary' : 'ghost'" @click="arrive(r)">{{ $t('وصلت') }}</UiButton>
            <UiButton v-if="r.status === 'arrived' && can('pos.sell')" size="sm" variant="primary" icon="cash" :to="`/parts?request=${r.id}`">{{ $t('بيعها') }}</UiButton>
            <UiButton v-if="['open', 'ordered', 'arrived'].includes(r.status)" size="sm" variant="ghost" icon="close" :aria-label="$t('إلغاء طلب {0}', [r.part_text])" @click="cancel(r)" />
          </span>
        </li>
      </ul>
    </section>

    <PartRequestForm :open="newOpen" @close="newOpen = false" @saved="newOpen = false; load()" />
    <UiModal :open="!!arr" :title="$t('«{0}» وصلت', [arr?.part_text || ''])" @close="arr = null">
      <div class="stack">
        <p class="sm t-2" style="margin:0">{{ $t('سجّلها في المخزون الأول (استلام بضاعة)، وبعدين اختار الصنف هنا عشان يطلع لوحده في الفاتورة.') }}</p>
        <div v-if="arrItem" class="prf-who"><UiIcon name="link" :size="16" /><span class="grow sm">{{ arrItem.name }}</span><span class="num sm">{{ fmtNum(arrItem.price) }}</span>
          <button type="button" class="vv-x" :aria-label="$t('شيل الصنف')" @click="arrItem = null"><UiIcon name="close" :size="12" /></button></div>
        <PartSearch v-else :placeholder="$t('الصنف اللي وصل (اختياري)')" @pick="(h: any) => (arrItem = h)" />
        <p class="caption t-3" style="margin:0">{{ arr?.customer_id || arr?.phone ? $t('هيوصل للعميل واتساب إن القطعة وصلت.') : $t('مفيش موبايل للعميل — كلّمه إنت.') }}</p>
      </div>
      <template #footer><UiButton variant="primary" icon="check" :loading="busy === 'arr'" @click="confirmArrive">{{ $t('وصلت — بلّغ العميل') }}</UiButton></template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiBadge, UiButton, UiEmpty, UiIcon, UiModal, UiSkeleton, confirm, fmtNum, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { stampIn } from '../bookings';
import { REQ_STATUS, REQ_TONE } from '../parts';
import PartRequestForm from '../components/PartRequestForm.vue';
import PartSearch from '../components/PartSearch.vue';
import '../bookings.css';
import '../books.css';
import '../vet.css';
import '../parts.css';

/** Parts asked for: open → ordered from the supplier → arrived (the customer hears) → sold at the counter. */
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
const stamp = (s: any) => stampIn(s, tz.value);
const TABS = [{ value: 'open', label: t('المفتوحة') }, { value: 'done', label: t('اتسلّمت') }, { value: 'cancelled', label: t('اتلغت') }];
const tab = ref('open'); const items = ref<any[] | null>(null); const busy = ref('');
async function load() { try { items.value = (await api.get(`/api/v1/parts/requests?tab=${tab.value}`)).items; } catch (e) { toast.error(errText(e)); items.value = []; } }
watch(tab, () => { items.value = null; load(); });
async function move(r: any, to: string, variantId?: string | null) {
  busy.value = r.id;
  try { await api.post(`/api/v1/parts/requests/${r.id}/${to}`, { variant_id: variantId ?? null }); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
const arr = ref<any>(null); const arrItem = ref<any>(null);
function arrive(r: any) { arr.value = r; arrItem.value = null; }
async function confirmArrive() {
  busy.value = 'arr';
  try { await api.post(`/api/v1/parts/requests/${arr.value.id}/arrived`, { variant_id: arrItem.value?.variant_id ?? null }); toast.success(t('اتسجلت إنها وصلت')); arr.value = null; await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function cancel(r: any) {
  if (!(await confirm({ title: t('تلغي طلب «{0}»؟', [r.part_text]), danger: true, confirmLabel: t('ألغي الطلب'), cancelLabel: t('سيبه') }))) return;
  await move(r, 'cancel');
}
const newOpen = ref(false);
onMounted(load);
</script>
<style>
.vci-chips{display:flex;flex-wrap:wrap;gap:8px}
.pr-row{display:grid;grid-template-columns:minmax(0,1fr) auto auto;gap:14px;align-items:center;padding:12px 18px}
.pr-row.arrived{background:color-mix(in srgb,var(--brand) 5%,transparent)}
.pr-main{display:flex;flex-direction:column;gap:2px;min-width:0}
.pr-act{display:flex;gap:6px;justify-content:flex-end;flex-wrap:wrap}
.pf-no{font-family:var(--mono);font-size:12px;color:var(--ink-2)}
.prf-who{display:flex;align-items:center;gap:8px;padding:10px 12px;border-radius:var(--r-2);background:var(--tile-2);color:var(--ink-2)}
@media (max-width:760px){.pr-row{grid-template-columns:minmax(0,1fr) auto}.pr-act{grid-column:1 / -1;justify-content:flex-start}}
</style>
