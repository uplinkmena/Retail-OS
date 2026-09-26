<template>
  <div class="stack lg">
    <PageHeader :title="$t('مرتجع للمورد')" :description="$t('الرجيع مش إعدام: البضاعة تطلع من الرف بسبب باسم المورد، والقيمة تنزل من اللي إحنا مدينين له — في حركة واحدة.')">
      <template #actions>
        <UiButton v-if="canAdd" variant="primary" icon="plus" @click="openNew">{{ $t('مرتجع جديد') }}</UiButton>
        <UiButton to="/purchases" variant="outline" icon="truck">{{ $t('طلبات الشراء') }}</UiButton>
      </template>
    </PageHeader>

    <section class="panel">
      <UiTabs v-model="f.status" :tabs="tabs" />
      <div class="panel-body flush">
        <UiTable :columns="columns" :rows="items" :loading="loading" row-key="id" clickable @row-click="(r: any) => open(r.id)">
          <template #cell-code="{ row }">
            <span class="stack" style="gap:0">
              <strong class="mono ltr" style="text-align:start">{{ row.code }}</strong>
              <span class="caption t-3">{{ row.supplier_name }}</span>
            </span>
          </template>
          <template #cell-reason="{ row }"><span class="sm">{{ row.reason }}</span></template>
          <template #cell-lines_count="{ row }"><span class="num">{{ row.lines_count }}</span></template>
          <template #cell-total="{ row }"><span class="num">{{ fmtMoney(row.total, currency) }}</span></template>
          <template #cell-status="{ row }"><UiBadge :tone="TONE[row.status]" dot>{{ STATUS[row.status] }}</UiBadge></template>
          <template #cell-created_at="{ row }"><span class="sm">{{ fmtRel(row.created_at) }}</span></template>
          <template #empty><UiEmpty icon="truck" :title="$t('مفيش مرتجعات')" :text="$t('لو حاجة رجعت للمورد، اكتبها هنا — الرف والحساب بيتحركوا مع بعض.')" /></template>
        </UiTable>
      </div>
      <div class="panel-foot">
        <span class="caption t-3">{{ $t('{0} مرتجع', [total]) }}</span>
        <UiPagination :offset="offset" :limit="limit" :count="items.length" :total="total" @change="(o: number) => { offset = o; reload(); }" />
      </div>
    </section>

    <UiDrawer :open="!!detail" :title="detail?.doc?.code || ''" :subtitle="detail?.doc?.supplier_name || ''" width="620px" @close="detail = null">
      <div v-if="detail" class="stack lg">
        <div class="row">
          <UiBadge :tone="TONE[detail.doc.status]" dot>{{ STATUS[detail.doc.status] }}</UiBadge>
          <span class="caption t-3">{{ detail.doc.warehouse_name }}</span>
        </div>
        <dl class="kv">
          <dt>{{ $t('السبب') }}</dt><dd>{{ detail.doc.reason }}</dd>
          <dt>{{ $t('القيمة') }}</dt><dd class="num">{{ fmtMoney(detail.doc.total, currency) }}</dd>
          <template v-if="detail.doc.po_code"><dt>{{ $t('على طلب الشراء') }}</dt><dd class="mono ltr">{{ detail.doc.po_code }}</dd></template>
          <template v-if="detail.doc.sent_at"><dt>{{ $t('طلعت') }}</dt><dd>{{ fmtDate(detail.doc.sent_at, true) }}</dd></template>
          <dt>{{ $t('كتبه') }}</dt><dd>{{ detail.doc.created_by_name || '—' }}</dd>
        </dl>
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('الأصناف') }}</h2></div>
          <div class="panel-body flush">
            <div v-for="l in detail.lines" :key="l.id" class="p-row">
              <span class="stack grow" style="gap:0;min-width:0">
                <strong class="sm truncate">{{ l.name }}</strong>
                <span v-if="l.note" class="caption t-3">{{ l.note }}</span>
              </span>
              <span class="caption t-3"><span class="num">{{ fmtNum(l.qty, 3) }}</span> × {{ fmtMoney(l.unit_cost, currency) }}</span>
              <span class="num sm">{{ fmtMoney(Number(l.qty) * Number(l.unit_cost), currency) }}</span>
            </div>
          </div>
        </section>
        <UiAlert v-if="detail.doc.status === 'draft'" tone="warning">{{ $t('لسه مسودة: البضاعة على الرف والحساب زي ما هو. أول ما تبعتها، الاتنين بيتحركوا.') }}</UiAlert>
      </div>
      <template v-if="detail && detail.doc.status === 'draft' && canSend" #footer>
        <UiButton variant="primary" icon="truck" :loading="busy === 'send'" @click="send">{{ $t('ابعتها للمورد') }}</UiButton>
      </template>
    </UiDrawer>

    <UiModal :open="formOpen" :title="$t('مرتجع للمورد')" width="720px" @close="formOpen = false">
      <div class="stack">
        <div class="form-grid">
          <UiField :label="$t('المورد')" required v-slot="x"><UiSelect :id="x.id" v-model="form.supplier_id" :options="supplierOptions" /></UiField>
          <UiField :label="$t('المخزن')" required v-slot="x"><UiSelect :id="x.id" v-model="form.warehouse_id" :options="whOptions" /></UiField>
        </div>
        <UiField :label="$t('السبب')" required :hint="$t('السبب بيتكتب في دفتر الحركة وفي حساب المورد.')" v-slot="x"><UiInput :id="x.id" v-model="form.reason" :placeholder="$t('الكرتونة كانت مبلولة')" /></UiField>
        <div class="stack sm-gap">
          <span class="label">{{ $t('الأصناف الراجعة') }}</span>
          <ItemPicker :exclude="lines.map((l) => l.variant_id)" @pick="addLine" />
          <UiEmpty v-if="!lines.length" icon="box" :title="$t('مفيش أصناف')" :text="$t('ابحث فوق بالاسم أو امسح الباركود.')" />
          <div v-for="(l, i) in lines" :key="l.variant_id" class="p-row">
            <span class="stack grow" style="gap:0;min-width:0">
              <strong class="sm truncate">{{ l.name }}</strong>
              <span class="caption t-3">{{ $t('الرصيد الحالي {0}', [fmtNum(l.on_hand, 3)]) }}</span>
            </span>
            <UiInput v-model.number="l.qty" type="number" min="0" :step="l.allows_decimal ? '0.001' : '1'" style="max-width:110px" />
            <UiInput v-model.number="l.unit_cost" type="number" min="0" inputmode="decimal" style="max-width:120px" />
            <UiButton size="sm" variant="ghost" icon="trash" :aria-label="$t('حذف السطر')" @click="lines.splice(i, 1)" />
          </div>
        </div>
        <div v-if="lines.length" class="row between">
          <span class="label">{{ $t('القيمة') }}</span>
          <strong class="num">{{ fmtMoney(draftTotal, currency) }}</strong>
        </div>
      </div>
      <template #footer>
        <UiButton variant="primary" :loading="busy === 'save'" :disabled="!formValid" @click="save">{{ $t('حفظ كمسودة') }}</UiButton>
        <UiButton variant="ghost" @click="formOpen = false">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import ItemPicker from '../components/ItemPicker.vue';
import { UiAlert, UiBadge, UiButton, UiDrawer, UiEmpty, UiField, UiInput, UiModal, UiPagination, UiSelect, UiTable, UiTabs, fmtDate, fmtMoney, fmtNum, fmtRel, toast } from '../../ui';
import { api, errText, qs as query } from '../../api';
import { can, me } from '../session';
import { useQueryState } from '../../shell/useQuery';
import { t } from '../../i18n';

const STATUS: Record<string, string> = { draft: t('مسودة'), sent: t('طلعت للمورد'), cancelled: t('ملغي') };
const TONE: Record<string, any> = { draft: 'warning', sent: 'success', cancelled: 'neutral' };

const f = useQueryState({ status: '' });
const items = ref<any[]>([]); const total = ref(0); const loading = ref(true); const busy = ref('');
const limit = 50; const offset = ref(0);
const detail = ref<any>(null); const formOpen = ref(false);
const suppliers = ref<any[]>([]); const warehouses = ref<any[]>([]);
const form = reactive<any>({ supplier_id: '', warehouse_id: '', reason: '' });
const lines = ref<any[]>([]);

const currency = computed(() => me.value?.tenant.currency || 'EGP');
const canAdd = computed(() => can('purchase.request'));
const canSend = computed(() => can('purchase.approve'));
const supplierOptions = computed(() => suppliers.value.map((s: any) => ({ value: s.id, label: s.name })));
const whOptions = computed(() => warehouses.value.map((w: any) => ({ value: w.id, label: w.name })));
const tabs = computed(() => [{ key: '', label: t('الكل') }, { key: 'draft', label: STATUS.draft }, { key: 'sent', label: STATUS.sent }]);
const columns = computed(() => [
  { key: 'code', label: t('المرتجع') },
  { key: 'reason', label: t('السبب') },
  { key: 'lines_count', label: t('أصناف'), num: true, align: 'end' as const, width: '90px' },
  { key: 'total', label: t('القيمة'), num: true, align: 'end' as const, width: '130px' },
  { key: 'status', label: t('الحالة'), width: '140px' },
  { key: 'created_at', label: t('اتعمل'), width: '110px' },
]);
const draftTotal = computed(() => lines.value.reduce((n, l) => n + Number(l.qty || 0) * Number(l.unit_cost || 0), 0));
const formValid = computed(() => !!form.supplier_id && !!form.warehouse_id && form.reason.trim().length >= 2 && lines.value.length > 0 && lines.value.every((l) => Number(l.qty) > 0));

function onHandOf(item: any) {
  const lvl = (item.levels || []).find((x: any) => x.warehouse_id === form.warehouse_id);
  return Number(lvl?.on_hand ?? 0);
}
function addLine(item: any, qty = 1) {
  const lvl = (item.levels || []).find((x: any) => x.warehouse_id === form.warehouse_id);
  lines.value.push({
    variant_id: item.variant_id, name: item.variant_name ? `${item.name} — ${item.variant_name}` : item.name,
    allows_decimal: item.allows_decimal, on_hand: onHandOf(item), qty,
    unit_cost: Number(lvl?.avg_cost ?? item.cost ?? 0),
  });
}
async function reload() {
  loading.value = true;
  try { const r = await api.get('/api/v1/supplier-returns' + query({ status: f.value.status, limit, offset: offset.value })); items.value = r.items; total.value = r.total; }
  catch (e) { toast.error(errText(e)); } finally { loading.value = false; }
}
function openNew() {
  Object.assign(form, { supplier_id: suppliers.value[0]?.id || '', warehouse_id: warehouses.value[0]?.id || '', reason: '' });
  lines.value = [];
  formOpen.value = true;
}
async function save() {
  busy.value = 'save';
  try {
    const r = await api.post('/api/v1/supplier-returns', {
      supplier_id: form.supplier_id, warehouse_id: form.warehouse_id, reason: form.reason.trim(),
      lines: lines.value.map((l) => ({ variant_id: l.variant_id, qty: Number(l.qty), unit_cost: Number(l.unit_cost) || 0 })),
    });
    formOpen.value = false; toast.success(t('المرتجع {0} اتحفظ', [r.doc.code])); detail.value = r; await reload();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function open(id: string) {
  try { detail.value = await api.get(`/api/v1/supplier-returns/${id}`); } catch (e) { toast.error(errText(e)); }
}
async function send() {
  busy.value = 'send';
  try { detail.value = await api.post(`/api/v1/supplier-returns/${detail.value.doc.id}/send`, {}); toast.success(t('البضاعة طلعت والحساب نزل')); await reload(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function boot() {
  try { suppliers.value = (await api.get('/api/v1/suppliers?limit=100')).items || []; } catch { suppliers.value = []; }
  try { warehouses.value = (await api.get('/api/v1/inventory/meta')).warehouses || []; } catch { warehouses.value = []; }
  await reload();
}
watch(() => f.value.status, () => { offset.value = 0; reload(); });
boot();
</script>
