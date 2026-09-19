<template>
  <UiDrawer :open="!!variantId" :title="d?.item ? title : $t('تفاصيل الصنف')" :subtitle="d?.item?.sku || ''" width="760px" @close="$emit('close')">
    <UiSkeleton v-if="loading" :lines="10" />
    <div v-else-if="d" class="stack lg">
      <div class="hstack">
        <ProductThumb :src="d.item.thumb" :name="d.item.name" size="md" />
        <div class="stack grow" style="gap:2px">
          <strong>{{ title }}</strong>
          <span class="caption t-3">{{ $t('سعر البيع {0}', [fmtMoney(d.item.price, currency)]) }}<template v-if="d.item.cost !== undefined"> · {{ $t('التكلفة {0}', [fmtMoney(d.item.cost, currency)]) }}</template></span>
        </div>
        <UiButton size="sm" icon="box" @click="$router.push(`/products/${d.item.product_id}`)">{{ $t('الصنف') }}</UiButton>
      </div>

      <section class="panel">
        <div class="panel-head"><h2>{{ $t('الرصيد في المخازن') }}</h2></div>
        <div class="panel-body flush">
          <div v-for="l in d.levels" :key="l.warehouse_id" class="p-row">
            <span class="grow">
              <strong class="sm">{{ l.warehouse_name }}</strong>
              <span v-if="l.branch_name" class="caption t-3"> · {{ l.branch_name }}</span><br>
              <span class="caption t-3">
                {{ $t('متاح {0}', [fmtNum(Number(l.on_hand) - Number(l.reserved), 3)]) }}
                <template v-if="Number(l.reserved) > 0"> · {{ $t('محجوز {0}', [fmtNum(l.reserved, 3)]) }}</template>
                <template v-if="Number(l.incoming) > 0"> · {{ $t('جاي {0}', [fmtNum(l.incoming, 3)]) }}</template>
                <template v-if="l.avg_cost"> · {{ $t('متوسط التكلفة {0}', [fmtMoney(l.avg_cost, currency)]) }}</template>
              </span>
            </span>
            <span class="num lvl-qty" :class="{ bad: Number(l.on_hand) < 0 }">{{ fmtNum(l.on_hand, 3) }}</span>
            <UiButton v-if="meta?.can.adjust" size="sm" variant="ghost" icon="edit" :aria-label="$t('حد الطلب')" :title="$t('حد الطلب')" @click="editReorder(l)" />
          </div>
        </div>
      </section>

      <section v-if="d.batches.length" class="panel">
        <div class="panel-head"><h2>{{ $t('التشغيلات والصلاحية') }}</h2></div>
        <div class="panel-body flush">
          <div v-for="b in d.batches" :key="b.id" class="p-row">
            <span class="grow"><strong class="sm mono ltr">{{ b.batch_no || '—' }}</strong><br><span class="caption t-3">{{ b.warehouse_name }}</span></span>
            <UiBadge v-if="b.expires_on" :tone="expiryTone(b.expires_on)">{{ fmtDate(b.expires_on) }}</UiBadge>
            <span class="num">{{ fmtNum(b.qty, 3) }}</span>
          </div>
        </div>
      </section>

      <section v-if="d.serials.length" class="panel">
        <div class="panel-head"><h2>{{ $t('الأرقام التسلسلية') }}</h2><span class="caption t-3">{{ d.serials.length }}</span></div>
        <div class="panel-body flush scroll-max">
          <div v-for="s in d.serials" :key="s.id" class="p-row">
            <span class="grow mono ltr sm">{{ s.serial }}</span>
            <span class="caption t-3">{{ s.warehouse_name }}</span>
            <UiBadge :tone="s.status === 'in_stock' ? 'success' : 'neutral'">{{ SERIAL_STATUS[s.status] || s.status }}</UiBadge>
          </div>
        </div>
      </section>

      <section class="panel">
        <div class="panel-head">
          <h2>{{ $t('الحجوزات') }}</h2>
          <UiButton v-if="meta?.can.adjust" size="sm" icon="plus" @click="reserveOpen = true">{{ $t('احجز كمية') }}</UiButton>
        </div>
        <div class="panel-body flush">
          <p v-if="!d.reservations.length" class="panel-body caption t-3">{{ $t('مفيش حجوزات على الصنف ده.') }}</p>
          <div v-for="r in d.reservations" :key="r.id" class="p-row">
            <span class="grow"><strong class="sm">{{ r.customer_label || $t('بدون اسم') }}</strong><br><span class="caption t-3">{{ r.warehouse_name }} · {{ fmtRel(r.created_at) }}</span></span>
            <span class="num">{{ fmtNum(r.qty, 3) }}</span>
            <UiButton v-if="meta?.can.adjust" size="sm" variant="ghost" icon="trash" :aria-label="$t('فك الحجز')" @click="release(r)" />
          </div>
        </div>
      </section>

      <section class="panel">
        <div class="panel-head"><h2>{{ $t('آخر الحركات') }}</h2><router-link class="link-btn sm" :to="`/stock/moves?variant_id=${variantId}`">{{ $t('الكل') }}</router-link></div>
        <div class="panel-body flush">
          <p v-if="!d.moves.length" class="panel-body caption t-3">{{ $t('لسه مفيش حركة على الصنف ده.') }}</p>
          <div v-for="m in d.moves" :key="m.id" class="p-row">
            <span class="grow"><strong class="sm">{{ REASONS[m.reason] || m.reason }}</strong><span v-if="m.doc_code" class="caption t-3 mono ltr"> {{ m.doc_code }}</span><br><span class="caption t-3">{{ m.warehouse_name }} · {{ fmtRel(m.at) }} · {{ m.actor_label }}</span></span>
            <span class="num pm" :class="Number(m.qty) > 0 ? 't-ok' : 't-bad'">{{ fmtSigned(m.qty) }}</span>
            <span class="caption t-3 num">{{ fmtNum(m.balance_after, 3) }}</span>
          </div>
        </div>
      </section>
    </div>

    <UiModal :open="reserveOpen" :title="$t('حجز كمية')" size="sm" @close="reserveOpen = false">
      <div class="stack">
        <UiField :label="$t('المخزن')" v-slot="x"><UiSelect :id="x.id" v-model="res.warehouse_id" :options="(d?.levels || []).map((l: any) => ({ value: l.warehouse_id, label: `${l.warehouse_name} (${fmtNum(Number(l.on_hand) - Number(l.reserved), 3)})` }))" /></UiField>
        <UiField :label="$t('الكمية')" required v-slot="x"><UiInput :id="x.id" v-model.number="res.qty" type="number" min="0" /></UiField>
        <UiField :label="$t('للعميل')" v-slot="x"><UiInput :id="x.id" v-model="res.customer_label" :placeholder="$t('اسم العميل أو رقمه')" /></UiField>
        <UiField :label="$t('ملاحظة')" v-slot="x"><UiInput :id="x.id" v-model="res.note" /></UiField>
      </div>
      <template #footer><UiButton variant="primary" :loading="busy" :disabled="!res.qty" @click="reserve">{{ $t('احجز') }}</UiButton><UiButton variant="ghost" @click="reserveOpen = false">{{ $t('إلغاء') }}</UiButton></template>
    </UiModal>

    <UiModal :open="!!reorder" :title="$t('حد الطلب')" size="sm" @close="reorder = null">
      <div class="stack">
        <p class="sm t-2">{{ $t('لما الرصيد ينزل للحد ده، الصنف هيظهر في «قرب يخلص».') }}</p>
        <UiField :label="$t('حد الطلب')" v-slot="x"><UiInput :id="x.id" v-model.number="reorderForm.reorder_point" type="number" min="0" /></UiField>
        <UiField :label="$t('الكمية المقترح طلبها')" v-slot="x"><UiInput :id="x.id" v-model.number="reorderForm.reorder_qty" type="number" min="0" /></UiField>
      </div>
      <template #footer><UiButton variant="primary" :loading="busy" @click="saveReorder">{{ $t('حفظ') }}</UiButton><UiButton variant="ghost" @click="reorder = null">{{ $t('إلغاء') }}</UiButton></template>
    </UiModal>
  </UiDrawer>
</template>
<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import ProductThumb from './ProductThumb.vue';
import { UiDrawer, UiModal, UiButton, UiBadge, UiField, UiInput, UiSelect, UiSkeleton, fmtNum, fmtMoney, fmtDate, fmtRel, fmtSigned, toast, confirm } from '../../ui';
import { api, errText } from '../../api';
import { t } from '../../i18n';
import { MOVE_REASONS as REASONS, SERIAL_STATUS } from '../labels';

const props = defineProps<{ variantId: string | null; meta: any }>();
const emit = defineEmits(['close', 'changed']);
const d = ref<any>(null); const loading = ref(false); const busy = ref(false);
const reserveOpen = ref(false); const reorder = ref<any>(null);
const res = reactive({ warehouse_id: '', qty: 1, customer_label: '', note: '' });
const reorderForm = reactive<{ reorder_point: number | null; reorder_qty: number | null }>({ reorder_point: null, reorder_qty: null });
const currency = computed(() => props.meta?.currency || 'EGP');
const title = computed(() => (d.value?.item ? d.value.item.name + (d.value.item.variant_name ? ` — ${d.value.item.variant_name}` : '') : ''));
const expiryTone = (s: string) => { const days = Math.ceil((new Date(s).getTime() - Date.now()) / 86400000); return days < 0 ? 'danger' : days <= 30 ? 'warning' : 'neutral'; };

async function load() {
  if (!props.variantId) { d.value = null; return; }
  loading.value = true;
  try {
    d.value = await api.get(`/api/v1/inventory/stock/${props.variantId}`);
    res.warehouse_id = d.value.levels[0]?.warehouse_id || '';
  } catch (e) { toast.error(errText(e)); } finally { loading.value = false; }
}
async function reserve() {
  busy.value = true;
  try {
    await api.post('/api/v1/inventory/reservations', { warehouse_id: res.warehouse_id, variant_id: props.variantId, qty: res.qty, customer_label: res.customer_label || null, note: res.note || null });
    toast.success(t('تم الحجز')); reserveOpen.value = false; res.qty = 1; res.customer_label = ''; res.note = '';
    await load(); emit('changed');
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
async function release(r: any) {
  if (!(await confirm({ title: t('فك الحجز؟'), message: r.customer_label ? t('الكمية هترجع متاحة للبيع.') : undefined, confirmLabel: t('فك الحجز') }))) return;
  try { await api.del(`/api/v1/inventory/reservations/${r.id}`); toast.success(t('اتفك الحجز')); await load(); emit('changed'); } catch (e) { toast.error(errText(e)); }
}
function editReorder(l: any) { reorder.value = l; reorderForm.reorder_point = l.reorder_point === null ? null : Number(l.reorder_point); reorderForm.reorder_qty = l.reorder_qty === null ? null : Number(l.reorder_qty); }
async function saveReorder() {
  busy.value = true;
  try {
    await api.put(`/api/v1/inventory/stock/${props.variantId}/reorder`, { warehouse_id: reorder.value.warehouse_id, reorder_point: reorderForm.reorder_point, reorder_qty: reorderForm.reorder_qty });
    toast.success(t('تم الحفظ')); reorder.value = null; await load(); emit('changed');
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
watch(() => props.variantId, load, { immediate: true });
</script>
<style>
.lvl-qty{font-size:16px;font-weight:600}
.lvl-qty.bad{color:var(--bad)}
.scroll-max{max-height:280px;overflow:auto}
</style>
