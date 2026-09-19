<template>
  <div class="stack lg">
    <PageHeader :title="isNew ? $t('تسوية مخزون جديدة') : doc?.code || $t('تسوية')" :description="isNew ? $t('اختار نوع التسوية والمخزن، وضيف الأصناف بالباركود أو بالاسم.') : ''">
      <template #status><UiBadge v-if="doc" :tone="DOC_TONE[doc.status]">{{ DOC_STATUS[doc.status] || doc.status }}</UiBadge></template>
      <template #actions>
        <template v-if="editable">
          <UiButton variant="primary" icon="check" :loading="busy" :disabled="!lines.length" @click="submit(true)">{{ $t('تسجيل التسوية') }}</UiButton>
          <UiButton :loading="busy" :disabled="!lines.length" @click="submit(false)">{{ $t('حفظ كمسودة') }}</UiButton>
        </template>
        <template v-else-if="doc?.status === 'pending' && meta?.can.approve">
          <UiButton variant="primary" icon="check" :loading="busy" @click="decide('approve')">{{ $t('موافقة وتسجيل') }}</UiButton>
          <UiButton variant="danger" icon="ban" :loading="busy" @click="decide('reject')">{{ $t('رفض') }}</UiButton>
        </template>
        <UiButton v-if="doc && ['draft', 'pending'].includes(doc.status) && meta?.can.adjust" variant="ghost" icon="trash" @click="cancelDoc">{{ $t('إلغاء المستند') }}</UiButton>
      </template>
    </PageHeader>

    <UiError v-if="error" @retry="load" />
    <UiSkeleton v-else-if="loading" :lines="8" />
    <template v-else>
      <UiAlert v-if="doc?.status === 'pending'" tone="warning" :title="$t('مستنية موافقة مدير')">{{ $t('قيمة التسوية {0} وهي فوق حد الموافقة، فمحدش يقدر يسجلها غير مدير عنده صلاحية الموافقة.', [fmtMoney(doc.total_value, currency)]) }}</UiAlert>
      <UiAlert v-if="doc?.status === 'rejected'" tone="danger" :title="$t('اترفضت')">{{ doc.decision_note }}</UiAlert>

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
                  <span class="caption t-3">{{ $t('الرصيد الحالي {0} {1}', [fmtNum(onHand(l), 3), l.unit_symbol || '']) }}</span>
                </span>
                <UiButton v-if="editable" size="sm" variant="ghost" icon="trash" :aria-label="$t('حذف السطر')" @click="lines.splice(i, 1)" />
              </div>
              <div class="ae-fields">
                <UiField :label="$t('الكمية')" required v-slot="x"><UiInput :id="x.id" v-model.number="l.qty" type="number" :step="l.allows_decimal ? '0.001' : '1'" :min="dir === 0 ? undefined : '0'" :disabled="!editable || l.serial_kind !== 'none'" /></UiField>
                <UiField v-if="dir >= 0 && showCost" :label="$t('تكلفة الوحدة')" v-slot="x"><UiInput :id="x.id" v-model.number="l.unit_cost" type="number" min="0" step="0.01" :disabled="!editable" /></UiField>
                <template v-if="l.track_expiry && dir > 0">
                  <UiField :label="$t('رقم التشغيلة')" v-slot="x"><UiInput :id="x.id" v-model="l.batch_no" :disabled="!editable" /></UiField>
                  <UiField :label="$t('تاريخ الانتهاء')" v-slot="x"><UiInput :id="x.id" v-model="l.expires_on" type="date" :disabled="!editable" /></UiField>
                </template>
                <UiField :label="$t('ملاحظة')" v-slot="x"><UiInput :id="x.id" v-model="l.note" :disabled="!editable" /></UiField>
              </div>
              <div v-if="l.serial_kind !== 'none'" class="stack sm-gap">
                <span class="label">{{ l.serial_kind === 'imei' ? $t('أرقام IMEI') : $t('الأرقام التسلسلية') }}</span>
                <ChipsInput v-if="editable" v-model="l.serials" :placeholder="$t('امسح أو اكتب الرقم واضغط Enter')" />
                <div v-else class="row"><span v-for="s in l.serials" :key="s" class="chip mono ltr">{{ s }}</span></div>
                <span class="caption t-3">{{ $t('الكمية بتتحسب من عدد الأرقام: {0}', [l.serials.length]) }}</span>
              </div>
            </div>
          </div>
        </section>

        <aside class="stack lg">
          <section class="panel">
            <div class="panel-head"><h2>{{ $t('نوع التسوية') }}</h2></div>
            <div class="panel-body stack sm-gap">
              <template v-if="editable">
                <button v-for="k in ADJUST_KIND_LIST" :key="k.value" type="button" class="pick" :class="{ on: form.kind === k.value }" @click="setKind(k.value)">
                  <span class="row between"><strong class="sm">{{ k.label }}</strong><UiIcon :name="k.dir > 0 ? 'arrow-down' : k.dir < 0 ? 'arrow-up' : 'edit'" :size="14" /></span>
                  <span class="caption t-3">{{ k.hint }}</span>
                </button>
              </template>
              <p v-else class="sm"><strong>{{ KINDS[doc.kind] }}</strong></p>
            </div>
          </section>
          <section class="panel">
            <div class="panel-head"><h2>{{ $t('بيانات التسوية') }}</h2></div>
            <div class="panel-body stack">
              <UiField :label="$t('المخزن')" required v-slot="x"><UiSelect :id="x.id" v-model="form.warehouse_id" :options="whOptions" :disabled="!editable" /></UiField>
              <UiField :label="$t('السبب')" v-slot="x"><UiTextarea :id="x.id" v-model="form.reason" :rows="2" :placeholder="$t('مثال: فاتورة مورد ٢٣٤، أو اتكسر في النقل')" :disabled="!editable" /></UiField>
              <dl v-if="doc" class="kv">
                <dt>{{ $t('أنشأها') }}</dt><dd>{{ doc.created_by_name || '—' }}</dd>
                <template v-if="doc.posted_at"><dt>{{ $t('سجّلها') }}</dt><dd>{{ doc.posted_by_name }} · {{ fmtDate(doc.posted_at, true) }}</dd></template>
                <template v-if="doc.approved_by_name"><dt>{{ $t('وافق عليها') }}</dt><dd>{{ doc.approved_by_name }}</dd></template>
              </dl>
            </div>
          </section>
          <section v-if="showCost && lines.length" class="panel">
            <div class="panel-body stack sm-gap">
              <div class="row between"><span class="t-2">{{ $t('إجمالي الكمية') }}</span><strong class="num pm">{{ fmtSigned(totalQty) }}</strong></div>
              <div class="row between"><span class="t-2">{{ $t('القيمة التقديرية') }}</span><strong class="num">{{ fmtMoney(totalValue, currency) }}</strong></div>
              <p v-if="meta?.settings.approval_value" class="caption t-3">{{ $t('التسويات من {0} وفوق بتستنى موافقة مدير.', [fmtMoney(meta.settings.approval_value, currency)]) }}</p>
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
import { UiButton, UiBadge, UiField, UiInput, UiSelect, UiTextarea, UiIcon, UiEmpty, UiAlert, UiError, UiSkeleton, fmtNum, fmtMoney, fmtDate, fmtSigned, toast, confirm, prompt } from '../../ui';
import { api, errText } from '../../api';
import { me } from '../session';
import { ADJUST_KIND_LIST, ADJUST_KINDS as KINDS, DOC_STATUS, DOC_TONE } from '../labels';
import { t } from '../../i18n';

const route = useRoute(); const router = useRouter();
const isNew = computed(() => route.params.id === 'new');
const meta = ref<any>(null); const doc = ref<any>(null); const lines = ref<any[]>([]);
const loading = ref(true); const busy = ref(false); const error = ref<any>(null);
const form = reactive({ warehouse_id: '', kind: 'receive', reason: '' });
const editable = computed(() => isNew.value || (doc.value?.status === 'draft' && meta.value?.can.adjust));
const currency = computed(() => meta.value?.currency || me.value?.tenant.currency || 'EGP');
const showCost = computed(() => !!meta.value?.can.cost);
const whOptions = computed(() => (meta.value?.warehouses || []).map((w: any) => ({ value: w.id, label: w.branch_name ? `${w.name} — ${w.branch_name}` : w.name })));
const dir = computed(() => ADJUST_KIND_LIST.find((k) => k.value === (doc.value?.kind || form.kind))?.dir ?? 0);
const onHand = (l: any) => Number((l.levels || []).find((x: any) => x.warehouse_id === form.warehouse_id)?.on_hand ?? 0);
const totalQty = computed(() => lines.value.reduce((n, l) => n + qtyOf(l) * (dir.value === 0 ? 1 : dir.value), 0));
const totalValue = computed(() => lines.value.reduce((n, l) => n + Math.abs(qtyOf(l)) * Number(l.unit_cost ?? l.avg_cost ?? 0), 0));
function qtyOf(l: any) { return l.serial_kind !== 'none' ? l.serials.length : Number(l.qty || 0); }

function setKind(k: string) {
  form.kind = k;
  const d = ADJUST_KIND_LIST.find((x) => x.value === k)?.dir ?? 0;
  if (d !== 0) for (const l of lines.value) l.qty = Math.abs(Number(l.qty) || 0);
}
function addLine(item: any, qty = 1) {
  const lvl = (item.levels || []).find((x: any) => x.warehouse_id === form.warehouse_id);
  lines.value.push({
    variant_id: item.variant_id, name: item.name, variant_name: item.variant_name, thumb: item.thumb,
    unit_symbol: item.unit_symbol, allows_decimal: item.allows_decimal, track_expiry: item.track_expiry, serial_kind: item.serial_kind,
    levels: item.levels, avg_cost: lvl?.avg_cost ?? item.cost ?? null,
    qty, unit_cost: lvl?.avg_cost ?? item.cost ?? null, batch_no: '', expires_on: '', serials: [], note: '',
  });
}
function payload() {
  return {
    warehouse_id: form.warehouse_id, kind: form.kind, reason: form.reason || null,
    lines: lines.value.map((l) => ({
      variant_id: l.variant_id, qty: qtyOf(l),
      unit_cost: l.unit_cost === '' || l.unit_cost === null ? null : Number(l.unit_cost),
      batch_no: l.batch_no || null, expires_on: l.expires_on || null,
      serials: l.serials.length ? l.serials : undefined, note: l.note || null,
    })),
  };
}
async function submit(post: boolean) {
  if (!form.warehouse_id) return toast.error(t('اختار المخزن'));
  if (lines.value.some((l) => qtyOf(l) <= 0)) return toast.error(t('فيه سطر كميته صفر'));
  busy.value = true;
  try {
    if (doc.value && !isNew.value) {
      await api.put(`/api/v1/inventory/adjustments/${doc.value.id}`, { reason: form.reason || null, lines: payload().lines });
      if (post) await api.post(`/api/v1/inventory/adjustments/${doc.value.id}/post`);
      toast.success(post ? t('اتسجلت') : t('اتحفظت'));
      router.push('/stock/adjustments');
      return;
    }
    const r = await api.post('/api/v1/inventory/adjustments', { ...payload(), post });
    toast.success(r.status === 'pending' ? t('اتبعتت لمدير للموافقة') : post ? t('اتسجلت التسوية {0}', [r.code]) : t('اتحفظت كمسودة'));
    router.push(`/stock/adjustments/${r.id}`);
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
async function decide(action: 'approve' | 'reject') {
  const note = await prompt({
    title: action === 'approve' ? t('موافقة على {0}؟', [doc.value.code]) : t('رفض {0}؟', [doc.value.code]),
    message: action === 'approve' ? t('المخزون هيتعدّل فورًا بعد الموافقة.') : undefined,
    label: action === 'approve' ? t('ملاحظة (اختياري)') : t('سبب الرفض'),
    confirmLabel: action === 'approve' ? t('موافقة') : t('رفض'), danger: action === 'reject',
  });
  if (note === null) return;
  if (action === 'reject' && note.trim().length < 3) return toast.error(t('اكتب سبب واضح'));
  busy.value = true;
  try { await api.post(`/api/v1/inventory/adjustments/${doc.value.id}/${action}`, { note: note || null }); toast.success(t('تم')); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
async function cancelDoc() {
  if (!(await confirm({ title: t('إلغاء {0}؟', [doc.value.code]), message: t('المستند هيفضل في السجل كملغي.'), confirmLabel: t('إلغاء المستند'), danger: true }))) return;
  try { await api.post(`/api/v1/inventory/adjustments/${doc.value.id}/cancel`); toast.success(t('اتلغى')); router.push('/stock/adjustments'); } catch (e) { toast.error(errText(e)); }
}
async function load() {
  error.value = null; loading.value = true;
  try {
    meta.value = await api.get('/api/v1/inventory/meta');
    form.warehouse_id = (route.query.warehouse_id as string) || meta.value.warehouses[0]?.id || '';
    if (route.query.kind) form.kind = String(route.query.kind);
    if (!isNew.value) {
      const r = await api.get(`/api/v1/inventory/adjustments/${route.params.id}`);
      doc.value = r.doc; form.warehouse_id = r.doc.warehouse_id; form.kind = r.doc.kind; form.reason = r.doc.reason || '';
      lines.value = r.lines.map((l: any) => ({
        variant_id: l.variant_id, name: l.name, variant_name: l.variant_name, thumb: l.thumb, unit_symbol: l.unit_symbol,
        allows_decimal: l.allows_decimal, track_expiry: l.track_expiry, serial_kind: l.serial_kind, levels: [],
        qty: Math.abs(Number(l.qty)), unit_cost: l.unit_cost === null ? null : Number(l.unit_cost),
        batch_no: l.batch_no || '', expires_on: l.expires_on ? String(l.expires_on).slice(0, 10) : '', serials: l.serials || [], note: l.note || '',
      }));
    }
  } catch (e) { error.value = e; } finally { loading.value = false; }
}
onMounted(load);
</script>
<style>
.ae-grid{display:grid;grid-template-columns:minmax(0,1fr) 320px;gap:var(--gap)}
.ae-line{display:flex;flex-direction:column;gap:10px;padding:12px;border:1px solid var(--line);border-radius:var(--r-2)}
.ae-fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px}
@media (max-width:900px){.ae-grid{grid-template-columns:1fr}}
</style>
