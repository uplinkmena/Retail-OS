<template>
  <div class="stack lg">
    <PageHeader :title="$t('الجملة وقوائم الأسعار')" :description="$t('قائمة أسعار لكل نوع عميل — بسعر لكل صنف من كمية معينة، أو خصم واحد على كل حاجة. العميل بياخد سعره على الكاشير وفي التطبيق من غير ما حد يفتكر.')">
      <template #actions>
        <UiButton v-if="canPrice" variant="primary" icon="plus" @click="openForm()">{{ $t('قائمة جديدة') }}</UiButton>
        <UiButton to="/customers" variant="outline" icon="users">{{ $t('العملاء') }}</UiButton>
      </template>
    </PageHeader>

    <section class="panel">
      <div class="panel-body flush">
        <UiTable :columns="columns" :rows="lists" :loading="loading" row-key="id" clickable @row-click="(r: any) => open(r.id)">
          <template #cell-name="{ row }">
            <span class="stack" style="gap:0">
              <strong class="sm">{{ row.name }}</strong>
              <span class="caption t-3 mono ltr">{{ row.code }}</span>
            </span>
          </template>
          <template #cell-rule="{ row }">
            <span class="sm">{{ row.discount_pct ? $t('خصم {0}٪ على اللي مش مسعّر', [fmtNum(row.discount_pct, 2)]) : $t('أسعار مكتوبة بس') }}</span>
          </template>
          <template #cell-items="{ row }"><span class="num">{{ fmtNum(row.items) }}</span></template>
          <template #cell-customers="{ row }"><span class="num">{{ fmtNum(row.customers) }}</span></template>
          <template #cell-status="{ row }"><UiBadge :tone="row.status === 'active' ? 'success' : 'neutral'" dot>{{ row.status === 'active' ? $t('شغّالة') : $t('موقوفة') }}</UiBadge></template>
          <template #empty><UiEmpty icon="tag" :title="$t('مفيش قوائم أسعار')" :text="$t('اعمل قائمة «جملة»، حط فيها الأسعار، وحط عليها المحلات اللي بتشتري بالكرتونة.')" /></template>
        </UiTable>
      </div>
    </section>

    <UiDrawer :open="!!detail" :title="detail?.list?.name || ''" :subtitle="detail?.list?.code || ''" width="760px" @close="detail = null">
      <div v-if="detail" class="stack lg">
        <div class="grid auto-3">
          <UiStat :label="$t('أصناف مسعّرة')" :value="fmtNum(detail.items.length)" />
          <UiStat :label="$t('عملاء على القائمة')" :value="fmtNum(detail.customers.length)" />
          <UiStat :label="$t('خصم عام')" :value="detail.list.discount_pct ? `${fmtNum(detail.list.discount_pct, 2)}٪` : '—'" />
        </div>

        <section class="panel">
          <div class="panel-head">
            <h2>{{ $t('الأسعار') }}</h2>
            <UiButton v-if="canPrice && dirty" size="sm" variant="primary" icon="check" :loading="busy === 'items'" @click="saveItems">{{ $t('حفظ الأسعار') }}</UiButton>
          </div>
          <div class="panel-body stack">
            <ItemPicker v-if="canPrice" :exclude="detail.items.map((i: any) => i.variant_id)" @pick="addItem" />
            <p v-if="!detail.items.length" class="caption t-3">{{ $t('مفيش أسعار مكتوبة. لو القائمة فيها خصم عام، هو اللي هيشتغل.') }}</p>
            <div v-for="(it, i) in detail.items" :key="it.variant_id + '-' + it.min_qty" class="pl-row">
              <span class="grow stack" style="gap:0">
                <strong class="sm">{{ it.product_name }}<span v-if="it.variant_name" class="t-2"> — {{ it.variant_name }}</span></strong>
                <span class="caption t-3">{{ $t('سعر التجزئة {0}', [fmtMoney(it.retail_price, currency)]) }}</span>
              </span>
              <UiField :label="$t('من كمية')" v-slot="x"><UiInput :id="x.id" v-model.number="it.min_qty" type="number" min="1" :disabled="!canPrice || !it.isNew" style="max-width:110px" @update:model-value="dirty = true" /></UiField>
              <UiField :label="$t('السعر')" v-slot="x"><UiInput :id="x.id" v-model.number="it.price" type="number" min="0" step="0.01" :disabled="!canPrice" style="max-width:130px" @update:model-value="dirty = true" /></UiField>
              <UiButton v-if="canPrice" size="sm" variant="ghost" icon="trash" :aria-label="$t('حذف')" @click="dropItem(i)" />
            </div>
          </div>
        </section>

        <section class="panel">
          <div class="panel-head"><h2>{{ $t('العملاء على القائمة دي') }}</h2><span class="caption t-3">{{ $t('{0} عميل', [detail.customers.length]) }}</span></div>
          <div class="panel-body flush">
            <p v-if="!detail.customers.length" class="p-row caption t-3">{{ $t('محدش عليها لسه. افتح ملف العميل وحطه على القائمة.') }}</p>
            <div v-for="c in detail.customers" :key="c.id" class="p-row">
              <span class="grow"><strong class="sm">{{ c.name }}</strong><br><span class="caption t-3 mono ltr">{{ c.phone || c.code }}</span></span>
            </div>
          </div>
        </section>
      </div>
      <template v-if="detail && canPrice" #footer>
        <UiButton variant="primary" icon="edit" @click="openForm(detail.list)">{{ $t('تعديل القائمة') }}</UiButton>
        <UiButton variant="danger" icon="trash" :loading="busy === 'del'" @click="remove">{{ $t('حذف') }}</UiButton>
      </template>
    </UiDrawer>

    <UiModal :open="formOpen" :title="editing ? $t('تعديل القائمة') : $t('قائمة أسعار جديدة')" @close="formOpen = false">
      <div class="stack">
        <div class="form-grid">
          <UiField :label="$t('الكود')" required v-slot="x"><UiInput :id="x.id" v-model="form.code" mono :disabled="!!editing" /></UiField>
          <UiField :label="$t('الاسم')" required v-slot="x"><UiInput :id="x.id" v-model="form.name" :placeholder="$t('أسعار الجملة')" /></UiField>
          <UiField :label="$t('النوع')" v-slot="x"><UiSelect :id="x.id" v-model="form.kind" :options="kindOptions" /></UiField>
          <UiField :label="$t('خصم عام ٪')" :hint="$t('بيتطبق على أي صنف مالوش سعر مكتوب هنا.')" v-slot="x"><UiInput :id="x.id" v-model="form.discount_pct" type="number" min="0" max="100" step="0.5" /></UiField>
          <UiField :label="$t('أقل طلب')" v-slot="x"><UiInput :id="x.id" v-model.number="form.min_order" type="number" min="0" inputmode="decimal" /></UiField>
          <UiField :label="$t('الحالة')" v-slot="x"><UiSelect :id="x.id" v-model="form.status" :options="statusOptions" /></UiField>
        </div>
        <UiField :label="$t('ملاحظة')" v-slot="x"><UiInput :id="x.id" v-model="form.note" /></UiField>
      </div>
      <template #footer>
        <UiButton variant="primary" :loading="busy === 'save'" :disabled="form.code.trim().length < 2 || form.name.trim().length < 2" @click="save">{{ $t('حفظ') }}</UiButton>
        <UiButton variant="ghost" @click="formOpen = false">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import ItemPicker from '../components/ItemPicker.vue';
import { UiBadge, UiButton, UiDrawer, UiEmpty, UiField, UiInput, UiModal, UiSelect, UiStat, UiTable, confirm, fmtMoney, fmtNum, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';

const lists = ref<any[]>([]); const loading = ref(true); const busy = ref(''); const dirty = ref(false);
const detail = ref<any>(null); const formOpen = ref(false); const editing = ref<any>(null);
const form = reactive<any>({ code: '', name: '', kind: 'wholesale', discount_pct: '', min_order: 0, note: '', status: 'active' });

const currency = computed(() => me.value?.tenant.currency || 'EGP');
const canPrice = computed(() => can('product.price'));
const kindOptions = computed(() => [{ value: 'wholesale', label: t('جملة') }, { value: 'special', label: t('سعر خاص') }]);
const statusOptions = computed(() => [{ value: 'active', label: t('شغّالة') }, { value: 'paused', label: t('موقوفة') }]);
const columns = computed(() => [
  { key: 'name', label: t('القائمة') },
  { key: 'rule', label: t('القاعدة') },
  { key: 'items', label: t('أصناف'), num: true, align: 'end' as const, width: '90px' },
  { key: 'customers', label: t('عملاء'), num: true, align: 'end' as const, width: '90px' },
  { key: 'status', label: t('الحالة'), width: '110px' },
]);

async function reload() {
  loading.value = true;
  try { lists.value = (await api.get('/api/v1/price-lists')).items; }
  catch (e) { toast.error(errText(e)); } finally { loading.value = false; }
}
async function open(id: string) {
  try { detail.value = await api.get(`/api/v1/price-lists/${id}?limit=200`); dirty.value = false; }
  catch (e) { toast.error(errText(e)); }
}
function addItem(item: any) {
  detail.value.items.unshift({
    variant_id: item.variant_id, product_name: item.name, variant_name: item.variant_name,
    retail_price: Number(item.price || 0), min_qty: 1, price: Number(item.price || 0), isNew: true,
  });
  dirty.value = true;
}
async function dropItem(i: number) {
  const it = detail.value.items[i];
  detail.value.items.splice(i, 1);
  if (it.isNew) return;
  try {
    await api.put(`/api/v1/price-lists/${detail.value.list.id}/items`, { items: [{ variant_id: it.variant_id, min_qty: it.min_qty, price: null }] });
    toast.success(t('اتشال'));
  } catch (e) { toast.error(errText(e)); await open(detail.value.list.id); }
}
async function saveItems() {
  busy.value = 'items';
  try {
    await api.put(`/api/v1/price-lists/${detail.value.list.id}/items`, {
      items: detail.value.items.map((i: any) => ({ variant_id: i.variant_id, min_qty: Number(i.min_qty) || 1, price: Number(i.price) })),
    });
    toast.success(t('الأسعار اتحفظت'));
    await open(detail.value.list.id); await reload();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
function openForm(l?: any) {
  editing.value = l || null;
  Object.assign(form, l
    ? { code: l.code, name: l.name, kind: l.kind, discount_pct: l.discount_pct ?? '', min_order: Number(l.min_order), note: l.note || '', status: l.status }
    : { code: '', name: '', kind: 'wholesale', discount_pct: '', min_order: 0, note: '', status: 'active' });
  formOpen.value = true;
}
async function save() {
  busy.value = 'save';
  const body = {
    code: form.code.trim(), name: form.name.trim(), kind: form.kind,
    discount_pct: String(form.discount_pct).trim() === '' ? null : Number(form.discount_pct),
    min_order: Number(form.min_order) || 0, note: form.note.trim() || null, status: form.status,
  };
  try {
    if (editing.value) await api.patch(`/api/v1/price-lists/${editing.value.id}`, body);
    else await api.post('/api/v1/price-lists', body);
    formOpen.value = false; toast.success(t('اتحفظ'));
    if (editing.value) await open(editing.value.id);
    await reload();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function remove() {
  if (!(await confirm({ title: t('حذف القائمة'), message: t('لازم تنقل العملاء اللي عليها الأول.'), confirmLabel: t('احذف'), danger: true }))) return;
  busy.value = 'del';
  try { await api.del(`/api/v1/price-lists/${detail.value.list.id}`); detail.value = null; toast.success(t('اتمسحت')); await reload(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
reload();
</script>
<style>
.pl-row{display:flex;gap:12px;align-items:flex-end;flex-wrap:wrap;padding:10px 0;border-bottom:1px solid var(--line)}
.pl-row:last-child{border-bottom:0}
</style>
