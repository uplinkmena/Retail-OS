<template>
  <div class="stack lg">
    <PageHeader :title="$t('الكوبونات')" :description="$t('عرض بميعاد وحد أقصى — مش وعد مفتوح. كل كوبون بيسجّل مين استخدمه وعلى أنهي فاتورة.')">
      <template #actions>
        <UiButton v-if="canManage" variant="primary" icon="plus" @click="openForm()">{{ $t('كوبون جديد') }}</UiButton>
        <UiButton to="/loyalty" variant="outline" icon="star">{{ $t('النقط') }}</UiButton>
      </template>
    </PageHeader>

    <section class="panel">
      <UiTabs v-model="f.status" :tabs="statusTabs" />
      <div class="panel-body row wrap">
        <UiInput v-model="f.q" icon="search" :placeholder="$t('الكود أو الاسم')" style="max-width:260px" @enter="apply" />
        <UiButton icon="search" @click="apply">{{ $t('بحث') }}</UiButton>
      </div>
      <div class="panel-body flush">
        <UiTable :columns="columns" :rows="items" :loading="loading" row-key="id" clickable @row-click="(r: any) => openDetail(r)">
          <template #cell-code="{ row }">
            <span class="stack" style="gap:0">
              <strong class="mono ltr" style="text-align:start">{{ row.code }}</strong>
              <span class="caption t-3">{{ row.name || (row.customer_name ? $t('لـ{0}', [row.customer_name]) : $t('للكل')) }}</span>
            </span>
          </template>
          <template #cell-value="{ row }">
            <span class="num">{{ row.kind === 'percent' ? `${fmtNum(row.value, 2)}٪` : fmtMoney(row.value, currency) }}</span>
            <span v-if="row.max_discount" class="caption t-3"> {{ $t('بحد أقصى {0}', [fmtMoney(row.max_discount, currency)]) }}</span>
          </template>
          <template #cell-min_order="{ row }"><span class="num">{{ Number(row.min_order) > 0 ? fmtMoney(row.min_order, currency) : '—' }}</span></template>
          <template #cell-used_count="{ row }">
            <span class="stack" style="gap:0">
              <span class="num">{{ fmtNum(row.used_count) }}<template v-if="row.usage_limit"> / {{ fmtNum(row.usage_limit) }}</template></span>
              <span class="caption t-3">{{ $t('خصم {0}', [fmtMoney(row.given, currency)]) }}</span>
            </span>
          </template>
          <template #cell-ends_at="{ row }"><span class="sm">{{ row.ends_at ? fmtDate(row.ends_at) : $t('مفتوح') }}</span></template>
          <template #cell-status="{ row }"><UiBadge :tone="TONE[row.status] || 'neutral'" dot>{{ STATUS[row.status] || row.status }}</UiBadge></template>
          <template #empty><UiEmpty icon="tag" :title="$t('مفيش كوبونات')" :text="$t('اعمل كوبون بكود يكتبه الكاشير أو العميل.')" /></template>
        </UiTable>
      </div>
      <div class="panel-foot">
        <span class="caption t-3">{{ $t('{0} كوبون', [total]) }}</span>
        <UiPagination :offset="offset" :limit="limit" :count="items.length" :total="total" @change="(o: number) => { offset = o; reload(); }" />
      </div>
    </section>

    <UiDrawer :open="!!detail" :title="detail?.coupon?.code || ''" :subtitle="detail?.coupon?.name || ''" width="620px" @close="detail = null">
      <div v-if="detail" class="stack lg">
        <div class="row">
          <UiBadge :tone="TONE[detail.coupon.status]" dot>{{ STATUS[detail.coupon.status] }}</UiBadge>
          <span class="caption t-3">{{ detail.coupon.kind === 'percent' ? $t('خصم نسبة') : $t('خصم مبلغ') }}</span>
        </div>
        <dl class="kv">
          <dt>{{ $t('الخصم') }}</dt><dd class="num">{{ detail.coupon.kind === 'percent' ? `${fmtNum(detail.coupon.value, 2)}٪` : fmtMoney(detail.coupon.value, currency) }}</dd>
          <template v-if="detail.coupon.max_discount"><dt>{{ $t('بحد أقصى') }}</dt><dd class="num">{{ fmtMoney(detail.coupon.max_discount, currency) }}</dd></template>
          <dt>{{ $t('أقل فاتورة') }}</dt><dd class="num">{{ fmtMoney(detail.coupon.min_order, currency) }}</dd>
          <dt>{{ $t('الاستخدام') }}</dt><dd class="num">{{ fmtNum(detail.coupon.used_count) }}<template v-if="detail.coupon.usage_limit"> / {{ fmtNum(detail.coupon.usage_limit) }}</template></dd>
          <dt>{{ $t('لكل عميل') }}</dt><dd class="num">{{ fmtNum(detail.coupon.per_customer_limit) }}</dd>
          <dt>{{ $t('فين') }}</dt><dd>{{ (detail.coupon.channels || []).map((ch: string) => CHANNELS[ch]).join('، ') }}</dd>
          <template v-if="detail.coupon.ends_at"><dt>{{ $t('ينتهي') }}</dt><dd>{{ fmtDate(detail.coupon.ends_at, true) }}</dd></template>
        </dl>
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('مين استخدمه') }}</h2><span class="caption t-3">{{ $t('{0} مرة', [detail.uses.length]) }}</span></div>
          <div class="panel-body flush">
            <p v-if="!detail.uses.length" class="p-row caption t-3">{{ $t('لسه محدش استخدمه.') }}</p>
            <div v-for="(u, i) in detail.uses" :key="i" class="p-row">
              <span class="grow">
                <strong class="sm">{{ u.customer_name || $t('عميل عابر') }}</strong><br>
                <span class="caption t-3 mono ltr">{{ u.sale_code || u.order_code || '—' }}</span>
                <span class="caption t-3"> · {{ fmtRel(u.at) }}</span>
              </span>
              <span class="num">{{ fmtMoney(u.amount, currency) }}</span>
            </div>
          </div>
        </section>
      </div>
      <template v-if="detail && canManage" #footer>
        <UiButton variant="primary" icon="edit" @click="openForm(detail.coupon)">{{ $t('تعديل') }}</UiButton>
        <UiButton variant="danger" icon="trash" :loading="busy === 'del'" @click="remove(detail.coupon)">{{ $t('حذف') }}</UiButton>
      </template>
    </UiDrawer>

    <UiModal :open="formOpen" :title="editing ? $t('تعديل الكوبون') : $t('كوبون جديد')" @close="formOpen = false">
      <div class="stack">
        <div class="form-grid">
          <UiField :label="$t('الكود')" required :hint="$t('اللي بيتكتب على الكاشير — حروف وأرقام.')" v-slot="x"><UiInput :id="x.id" v-model="form.code" mono /></UiField>
          <UiField :label="$t('الاسم')" v-slot="x"><UiInput :id="x.id" v-model="form.name" :placeholder="$t('عرض رمضان')" /></UiField>
          <UiField :label="$t('النوع')" v-slot="x"><UiSelect :id="x.id" v-model="form.kind" :options="kindOptions" /></UiField>
          <UiField :label="form.kind === 'percent' ? $t('النسبة ٪') : $t('المبلغ')" required v-slot="x"><UiInput :id="x.id" v-model.number="form.value" type="number" min="0" inputmode="decimal" /></UiField>
          <UiField v-if="form.kind === 'percent'" :label="$t('أقصى خصم')" :hint="$t('عشان النسبة ماتجريش على فاتورة كبيرة.')" v-slot="x"><UiInput :id="x.id" v-model="form.max_discount" type="number" min="0" inputmode="decimal" /></UiField>
          <UiField :label="$t('أقل فاتورة')" v-slot="x"><UiInput :id="x.id" v-model.number="form.min_order" type="number" min="0" inputmode="decimal" /></UiField>
          <UiField :label="$t('عدد مرات الاستخدام')" :hint="$t('سيبها فاضية لو مفيش حد.')" v-slot="x"><UiInput :id="x.id" v-model="form.usage_limit" type="number" min="1" /></UiField>
          <UiField :label="$t('لكل عميل')" v-slot="x"><UiInput :id="x.id" v-model.number="form.per_customer_limit" type="number" min="1" /></UiField>
          <UiField :label="$t('ينتهي في')" v-slot="x"><UiInput :id="x.id" v-model="form.ends_on" type="date" /></UiField>
          <UiField :label="$t('الحالة')" v-slot="x"><UiSelect :id="x.id" v-model="form.status" :options="statusOptions" /></UiField>
        </div>
        <UiField :label="$t('يتستخدم فين')" v-slot="x">
          <div class="row">
            <UiSwitch :model-value="form.channels.includes('pos')" :label="$t('على الكاشير')" @update:model-value="(v: boolean) => toggleChannel('pos', v)" />
            <UiSwitch :model-value="form.channels.includes('online')" :label="$t('في التطبيق')" @update:model-value="(v: boolean) => toggleChannel('online', v)" />
          </div>
        </UiField>
      </div>
      <template #footer>
        <UiButton variant="primary" :loading="busy === 'save'" :disabled="!formValid" @click="save">{{ $t('حفظ') }}</UiButton>
        <UiButton variant="ghost" @click="formOpen = false">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiBadge, UiButton, UiDrawer, UiEmpty, UiField, UiInput, UiModal, UiPagination, UiSelect, UiSwitch, UiTable, UiTabs, confirm, fmtDate, fmtMoney, fmtNum, fmtRel, toast } from '../../ui';
import { api, errText, qs as query } from '../../api';
import { can, me } from '../session';
import { useQueryState } from '../../shell/useQuery';
import { t } from '../../i18n';

const STATUS: Record<string, string> = { active: t('شغّال'), paused: t('موقوف'), expired: t('منتهي') };
const TONE: Record<string, any> = { active: 'success', paused: 'neutral', expired: 'warning' };
const CHANNELS: Record<string, string> = { pos: t('الكاشير'), online: t('التطبيق') };

const f = useQueryState({ status: '', q: '' });
const items = ref<any[]>([]); const total = ref(0); const loading = ref(true); const busy = ref('');
const limit = 50; const offset = ref(0);
const detail = ref<any>(null); const formOpen = ref(false); const editing = ref<any>(null);
const form = reactive<any>({ code: '', name: '', kind: 'percent', value: 10, max_discount: '', min_order: 0, usage_limit: '', per_customer_limit: 1, ends_on: '', status: 'active', channels: ['pos', 'online'] });

const currency = computed(() => me.value?.tenant.currency || 'EGP');
const canManage = computed(() => can('promotion.manage'));
const statusTabs = computed(() => [{ key: '', label: t('الكل') }, { key: 'active', label: STATUS.active }, { key: 'paused', label: STATUS.paused }]);
const kindOptions = computed(() => [{ value: 'percent', label: t('نسبة ٪') }, { value: 'amount', label: t('مبلغ') }]);
const statusOptions = computed(() => [{ value: 'active', label: STATUS.active }, { value: 'paused', label: STATUS.paused }]);
const formValid = computed(() => form.code.trim().length >= 3 && Number(form.value) > 0 && form.channels.length > 0);
const columns = computed(() => [
  { key: 'code', label: t('الكود') },
  { key: 'value', label: t('الخصم'), width: '180px' },
  { key: 'min_order', label: t('أقل فاتورة'), num: true, align: 'end' as const, width: '120px' },
  { key: 'used_count', label: t('الاستخدام'), width: '170px' },
  { key: 'ends_at', label: t('ينتهي'), width: '120px' },
  { key: 'status', label: t('الحالة'), width: '110px' },
]);

function toggleChannel(ch: string, on: boolean) {
  const i = form.channels.indexOf(ch);
  if (on && i < 0) form.channels.push(ch);
  if (!on && i >= 0 && form.channels.length > 1) form.channels.splice(i, 1);
}
async function reload() {
  loading.value = true;
  try { const r = await api.get('/api/v1/coupons' + query({ status: f.value.status, q: f.value.q, limit, offset: offset.value })); items.value = r.items; total.value = r.total; }
  catch (e) { toast.error(errText(e)); } finally { loading.value = false; }
}
function apply() { offset.value = 0; reload(); }
async function openDetail(r: any) {
  try { detail.value = await api.get(`/api/v1/coupons/${r.id}`); }
  catch (e) { toast.error(errText(e)); }
}
function openForm(cp?: any) {
  editing.value = cp || null;
  Object.assign(form, cp
    ? { code: cp.code, name: cp.name || '', kind: cp.kind, value: Number(cp.value), max_discount: cp.max_discount ?? '', min_order: Number(cp.min_order), usage_limit: cp.usage_limit ?? '', per_customer_limit: cp.per_customer_limit, ends_on: cp.ends_at ? String(cp.ends_at).slice(0, 10) : '', status: cp.status, channels: [...(cp.channels || ['pos', 'online'])] }
    : { code: '', name: '', kind: 'percent', value: 10, max_discount: '', min_order: 0, usage_limit: '', per_customer_limit: 1, ends_on: '', status: 'active', channels: ['pos', 'online'] });
  formOpen.value = true;
}
async function save() {
  busy.value = 'save';
  const body = {
    code: form.code.trim(), name: form.name.trim() || null, kind: form.kind, value: Number(form.value),
    max_discount: String(form.max_discount).trim() === '' ? null : Number(form.max_discount),
    min_order: Number(form.min_order) || 0,
    usage_limit: String(form.usage_limit).trim() === '' ? null : Number(form.usage_limit),
    per_customer_limit: Number(form.per_customer_limit) || 1,
    ends_at: form.ends_on ? new Date(`${form.ends_on}T23:59:59`).toISOString() : null,
    channels: form.channels, status: form.status,
  };
  try {
    if (editing.value) await api.put(`/api/v1/coupons/${editing.value.id}`, body);
    else await api.post('/api/v1/coupons', body);
    formOpen.value = false; detail.value = null; toast.success(t('اتحفظ')); await reload();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function remove(cp: any) {
  if (!(await confirm({ title: t('حذف الكوبون'), message: t('لو حد استخدمه هيتوقف بدل ما يتمسح، عشان الفواتير تفضل تشير ليه.'), confirmLabel: t('احذف'), danger: true }))) return;
  busy.value = 'del';
  try { const r = await api.del(`/api/v1/coupons/${cp.id}`); detail.value = null; toast.success(r.paused ? t('اتوقف') : t('اتمسح')); await reload(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
watch(() => f.value.status, () => { offset.value = 0; reload(); });
reload();
</script>
