<template>
  <div class="stack lg">
    <PageHeader :title="isNew ? $t('تحويل جديد') : doc?.code || $t('تحويل')" :description="isNew ? $t('حدد المخزن اللي البضاعة هتخرج منه والمخزن اللي هتروحله، وضيف الأصناف.') : ''">
      <template #status><UiBadge v-if="doc" :tone="DOC_TONE[doc.status]">{{ DOC_STATUS[doc.status] || doc.status }}</UiBadge></template>
      <template #actions>
        <template v-if="editable">
          <UiButton variant="primary" icon="truck" :loading="busy" :disabled="!lines.length" @click="save(true)">{{ $t('إرسال التحويل') }}</UiButton>
          <UiButton :loading="busy" :disabled="!lines.length" @click="save(false)">{{ $t('حفظ كمسودة') }}</UiButton>
        </template>
        <UiButton v-else-if="doc?.status === 'sent' && meta?.can.transfer" variant="primary" icon="check" :loading="busy" @click="receive">{{ $t('استلام') }}</UiButton>
        <UiButton v-if="doc?.status === 'draft' && meta?.can.transfer" variant="ghost" icon="trash" @click="cancelDoc">{{ $t('إلغاء') }}</UiButton>
      </template>
    </PageHeader>

    <UiError v-if="error" @retry="load" />
    <UiSkeleton v-else-if="loading" :lines="8" />
    <template v-else>
      <UiAlert v-if="doc?.status === 'sent'" tone="warning" :title="$t('البضاعة في الطريق')">
        {{ $t('خرجت من «{0}» يوم {1}. عدّل الكميات اللي وصلت فعلًا قبل ما تضغط استلام؛ أي نقص هيفضل مكتوب على المستند.', [doc.from_name, fmtDate(doc.sent_at, true)]) }}
      </UiAlert>
      <UiAlert v-if="doc?.status === 'received' && shortfall" tone="danger" :title="$t('وصل ناقص {0}', [fmtNum(shortfall, 3)])">{{ $t('الفرق ده خرج من المخزن الأول ومَوصلش. راجع مع اللي نقل البضاعة.') }}</UiAlert>

      <div class="ae-grid">
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('الأصناف') }}</h2><span v-if="lines.length" class="caption t-3">{{ $t('{0} سطر', [lines.length]) }}</span></div>
          <div class="panel-body stack">
            <ItemPicker v-if="editable" :exclude="lines.map((l) => l.variant_id)" @pick="addLine" />
            <UiEmpty v-if="!lines.length" icon="box" :title="$t('مفيش أصناف')" :text="editable ? $t('ابحث فوق بالاسم أو امسح الباركود.') : ''" />
            <div v-for="(l, i) in lines" :key="l.variant_id + i" class="ae-line">
              <div class="hstack">
                <ProductThumb :src="l.thumb" :name="l.name" size="sm" />
                <span class="grow stack" style="gap:0">
                  <strong class="sm">{{ l.name }}<span v-if="l.variant_name" class="t-2"> — {{ l.variant_name }}</span></strong>
                  <span class="caption t-3">
                    <template v-if="editable">{{ $t('المتاح في المخزن {0}', [fmtNum(sourceQty(l), 3)]) }}</template>
                    <template v-else>{{ $t('اتبعت {0}', [fmtNum(l.qty_sent ?? l.qty, 3)]) }}<template v-if="l.batch_no"> · {{ $t('تشغيلة {0}', [l.batch_no]) }}</template></template>
                  </span>
                </span>
                <UiButton v-if="editable" size="sm" variant="ghost" icon="trash" :aria-label="$t('حذف السطر')" @click="lines.splice(i, 1)" />
              </div>
              <div class="ae-fields">
                <UiField v-if="editable" :label="$t('الكمية')" required v-slot="x"><UiInput :id="x.id" v-model.number="l.qty" type="number" :step="l.allows_decimal ? '0.001' : '1'" min="0" :disabled="l.serial_kind !== 'none'" /></UiField>
                <UiField v-else-if="receiving" :label="$t('الكمية اللي وصلت')" v-slot="x"><UiInput :id="x.id" v-model.number="l.qty_received" type="number" :step="l.allows_decimal ? '0.001' : '1'" min="0" :max="Number(l.qty_sent)" /></UiField>
                <UiField v-else-if="doc?.status === 'received'" :label="$t('وصل')" v-slot="x"><UiInput :id="x.id" :model-value="fmtNum(l.qty_received, 3)" disabled /></UiField>
                <UiField :label="$t('ملاحظة')" v-slot="x"><UiInput :id="x.id" v-model="l.note" :disabled="!editable" /></UiField>
              </div>
              <div v-if="l.serial_kind !== 'none'" class="stack sm-gap">
                <span class="label">{{ l.serial_kind === 'imei' ? $t('أرقام IMEI') : $t('الأرقام التسلسلية') }}</span>
                <ChipsInput v-if="editable" v-model="l.serials" :placeholder="$t('امسح أو اكتب الرقم واضغط Enter')" />
                <div v-else class="row"><span v-for="s in l.serials" :key="s" class="chip mono ltr">{{ s }}</span></div>
              </div>
            </div>
          </div>
        </section>

        <aside class="stack lg">
          <section class="panel">
            <div class="panel-head"><h2>{{ $t('من وإلى') }}</h2></div>
            <div class="panel-body stack">
              <UiField :label="$t('من مخزن')" required v-slot="x"><UiSelect :id="x.id" v-model="form.from_warehouse_id" :options="whOptions" :disabled="!editable" @update:model-value="refreshSource" /></UiField>
              <UiField :label="$t('إلى مخزن')" required v-slot="x"><UiSelect :id="x.id" v-model="form.to_warehouse_id" :options="whOptions.filter((w: any) => w.value !== form.from_warehouse_id)" :disabled="!editable" /></UiField>
              <UiField :label="$t('ملاحظة')" v-slot="x"><UiTextarea :id="x.id" v-model="form.note" :rows="2" :disabled="!editable" /></UiField>
              <dl v-if="doc" class="kv">
                <dt>{{ $t('أنشأه') }}</dt><dd>{{ doc.created_by_name || '—' }}</dd>
                <template v-if="doc.sent_at"><dt>{{ $t('بعته') }}</dt><dd>{{ doc.sent_by_name }} · {{ fmtDate(doc.sent_at, true) }}</dd></template>
                <template v-if="doc.received_at"><dt>{{ $t('استلمه') }}</dt><dd>{{ doc.received_by_name }} · {{ fmtDate(doc.received_at, true) }}</dd></template>
              </dl>
            </div>
          </section>
        </aside>
      </div>
    </template>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import ProductThumb from '../components/ProductThumb.vue';
import ItemPicker from '../components/ItemPicker.vue';
import ChipsInput from '../components/ChipsInput.vue';
import { UiButton, UiBadge, UiField, UiInput, UiSelect, UiTextarea, UiEmpty, UiAlert, UiError, UiSkeleton, fmtNum, fmtDate, toast, confirm } from '../../ui';
import { api, errText } from '../../api';
import { DOC_STATUS, DOC_TONE } from '../labels';
import { t } from '../../i18n';

const route = useRoute(); const router = useRouter();
const isNew = computed(() => route.params.id === 'new');
const meta = ref<any>(null); const doc = ref<any>(null); const lines = ref<any[]>([]);
const loading = ref(true); const busy = ref(false); const error = ref<any>(null);
const form = reactive({ from_warehouse_id: '', to_warehouse_id: '', note: '' });
const editable = computed(() => isNew.value || (doc.value?.status === 'draft' && meta.value?.can.transfer));
const receiving = computed(() => doc.value?.status === 'sent' && meta.value?.can.transfer);
const whOptions = computed(() => (meta.value?.warehouses || []).map((w: any) => ({ value: w.id, label: w.branch_name ? `${w.name} — ${w.branch_name}` : w.name })));
const shortfall = computed(() => (doc.value ? Math.max(0, Number(doc.value.total_sent) - Number(doc.value.total_received)) : 0));
const sourceQty = (l: any) => Number((l.levels || []).find((x: any) => x.warehouse_id === form.from_warehouse_id)?.on_hand ?? l.source_on_hand ?? 0);

function addLine(item: any, qty = 1) {
  lines.value.push({
    variant_id: item.variant_id, name: item.name, variant_name: item.variant_name, thumb: item.thumb,
    unit_symbol: item.unit_symbol, allows_decimal: item.allows_decimal, serial_kind: item.serial_kind, levels: item.levels,
    qty, serials: [], note: '',
  });
}
function refreshSource() { /* the balances travel with each line, so switching the source only changes what is shown */ }
function payload() {
  return {
    from_warehouse_id: form.from_warehouse_id, to_warehouse_id: form.to_warehouse_id, note: form.note || null,
    lines: lines.value.map((l) => ({ variant_id: l.variant_id, qty: l.serial_kind !== 'none' ? l.serials.length : Number(l.qty || 0), serials: l.serials.length ? l.serials : undefined, note: l.note || null })),
  };
}
async function save(send: boolean) {
  if (!form.from_warehouse_id || !form.to_warehouse_id) return toast.error(t('اختار المخزنين'));
  if (form.from_warehouse_id === form.to_warehouse_id) return toast.error(t('اختار مخزنين مختلفين'));
  if (payload().lines.some((l) => l.qty <= 0)) return toast.error(t('فيه سطر كميته صفر'));
  busy.value = true;
  try {
    if (doc.value && !isNew.value) {
      await api.put(`/api/v1/inventory/transfers/${doc.value.id}`, { note: form.note || null, lines: payload().lines });
      if (send) await api.post(`/api/v1/inventory/transfers/${doc.value.id}/send`);
      toast.success(send ? t('اتبعت') : t('اتحفظ'));
      await load();
      return;
    }
    const r = await api.post('/api/v1/inventory/transfers', { ...payload(), send });
    toast.success(send ? t('اتبعت التحويل {0}', [r.code]) : t('اتحفظ كمسودة'));
    router.push(`/stock/transfers/${r.id}`);
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
async function receive() {
  const short = lines.value.filter((l) => Number(l.qty_received) < Number(l.qty_sent));
  const ok = await confirm({
    title: t('استلام {0}؟', [doc.value.code]),
    message: short.length ? t('فيه {0} صنف وصلوا ناقص. النقص هيتسجل على المستند ومش هيرجع للمخزن الأول.', [short.length]) : t('الكميات هتدخل مخزن «{0}» دلوقتي.', [doc.value.to_name]),
    confirmLabel: t('استلام'), danger: short.length > 0,
  });
  if (!ok) return;
  busy.value = true;
  try {
    await api.post(`/api/v1/inventory/transfers/${doc.value.id}/receive`, { lines: lines.value.map((l) => ({ line_id: l.id, qty_received: Number(l.qty_received), serials: l.serials?.length ? l.serials : undefined })) });
    toast.success(t('اتستلم')); await load();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
async function cancelDoc() {
  if (!(await confirm({ title: t('إلغاء {0}؟', [doc.value.code]), confirmLabel: t('إلغاء المستند'), danger: true }))) return;
  try { await api.post(`/api/v1/inventory/transfers/${doc.value.id}/cancel`); toast.success(t('اتلغى')); router.push('/stock/transfers'); } catch (e) { toast.error(errText(e)); }
}
async function load() {
  error.value = null; loading.value = true;
  try {
    meta.value = await api.get('/api/v1/inventory/meta');
    const wh = meta.value.warehouses || [];
    form.from_warehouse_id = (route.query.from as string) || wh[0]?.id || '';
    form.to_warehouse_id = wh.find((w: any) => w.id !== form.from_warehouse_id)?.id || '';
    if (!isNew.value) {
      const r = await api.get(`/api/v1/inventory/transfers/${route.params.id}`);
      doc.value = r.doc; form.from_warehouse_id = r.doc.from_warehouse_id; form.to_warehouse_id = r.doc.to_warehouse_id; form.note = r.doc.note || '';
      lines.value = r.lines.map((l: any) => ({
        id: l.id, variant_id: l.variant_id, name: l.name, variant_name: l.variant_name, thumb: l.thumb, unit_symbol: l.unit_symbol,
        allows_decimal: l.allows_decimal, serial_kind: l.serial_kind, batch_no: l.batch_no, source_on_hand: l.source_on_hand,
        qty: Number(l.qty), qty_sent: l.qty_sent === null ? null : Number(l.qty_sent),
        qty_received: l.qty_received === null ? Number(l.qty_sent ?? l.qty) : Number(l.qty_received),
        serials: l.serials || [], note: l.note || '', levels: [],
      }));
    }
  } catch (e) { error.value = e; } finally { loading.value = false; }
}
onMounted(load);
</script>
