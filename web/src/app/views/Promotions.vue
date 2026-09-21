<template>
  <div class="stack lg">
    <PageHeader :title="$t('العروض')" :description="$t('العرض بيتحسب على السيرفر وبينزل من السلة لوحده — مش قرار كاشير، فمش بيتحسب على حد الخصم بتاعه.')">
      <template #actions>
        <UiButton v-if="canManage" variant="primary" icon="plus" @click="openForm()">{{ $t('عرض جديد') }}</UiButton>
        <UiButton to="/coupons" variant="outline" icon="tag">{{ $t('الكوبونات') }}</UiButton>
      </template>
    </PageHeader>

    <section class="panel">
      <UiTabs v-model="tab" :tabs="tabs" />
      <div class="panel-body flush">
        <UiTable :columns="columns" :rows="items" :loading="loading" row-key="id" clickable @row-click="(r: any) => openDetail(r)">
          <template #cell-name="{ row }">
            <span class="stack" style="gap:0">
              <strong class="sm">{{ row.name }}</strong>
              <span class="caption t-3 mono ltr">{{ row.code }}</span>
            </span>
          </template>
          <template #cell-label="{ row }"><span class="sm">{{ row.label }}</span></template>
          <template #cell-scope="{ row }"><span class="sm">{{ SCOPE[row.scope] }}<template v-if="row.scope !== 'all'"> ({{ row.scope_ids.length }})</template></span></template>
          <template #cell-window="{ row }"><span class="caption t-3">{{ windowText(row) }}</span></template>
          <template #cell-used_count="{ row }">
            <span class="stack" style="gap:0">
              <span class="num">{{ fmtNum(row.used_count) }}<template v-if="row.usage_limit"> / {{ fmtNum(row.usage_limit) }}</template></span>
              <span class="caption t-3">{{ $t('خصم {0}', [fmtMoney(row.given, currency)]) }}</span>
            </span>
          </template>
          <template #cell-status="{ row }">
            <UiBadge :tone="row.status !== 'active' ? 'neutral' : row.running ? 'success' : 'warning'" dot>
              {{ row.status !== 'active' ? $t('موقوف') : row.running ? $t('شغّال') : $t('برّه ميعاده') }}
            </UiBadge>
          </template>
          <template #empty><UiEmpty icon="percent" :title="$t('مفيش عروض')" :text="$t('اعمل «اشترِ ٢ خُد ١» أو «٣ بـ ١٠٠» أو خصم نسبة على تصنيف — والباقي بيتحسب لوحده.')" /></template>
        </UiTable>
      </div>
      <div class="panel-foot">
        <span class="caption t-3">{{ $t('{0} عرض', [total]) }}</span>
        <UiPagination :offset="offset" :limit="limit" :count="items.length" :total="total" @change="(o: number) => { offset = o; reload(); }" />
      </div>
    </section>

    <UiDrawer :open="!!detail" :title="detail?.promotion?.name || ''" :subtitle="detail?.promotion?.label || ''" width="620px" @close="detail = null">
      <div v-if="detail" class="stack lg">
        <dl class="kv">
          <dt>{{ $t('الكود') }}</dt><dd class="mono ltr">{{ detail.promotion.code }}</dd>
          <dt>{{ $t('على') }}</dt><dd>{{ SCOPE[detail.promotion.scope] }}<template v-if="detail.promotion.scope !== 'all'"> — {{ scopeNames(detail.promotion) }}</template></dd>
          <dt>{{ $t('المدة') }}</dt><dd>{{ windowText(detail.promotion) }}</dd>
          <dt>{{ $t('فين') }}</dt><dd>{{ (detail.promotion.channels || []).map((c: string) => CHANNELS[c]).join('، ') }}</dd>
          <template v-if="detail.promotion.tiers?.length"><dt>{{ $t('لمستويات') }}</dt><dd>{{ detail.promotion.tiers.map((k: string) => tierChoices.find((x: any) => x.key === k)?.name || k).join('، ') }}</dd></template>
          <template v-if="detail.promotion.min_amount"><dt>{{ $t('أقل فاتورة') }}</dt><dd class="num">{{ fmtMoney(detail.promotion.min_amount, currency) }}</dd></template>
          <template v-if="detail.promotion.min_qty"><dt>{{ $t('أقل كمية') }}</dt><dd class="num">{{ fmtNum(detail.promotion.min_qty, 3) }}</dd></template>
          <dt>{{ $t('الترتيب') }}</dt><dd class="num">{{ detail.promotion.priority }}<span v-if="detail.promotion.exclusive" class="caption t-3"> · {{ $t('بيقفل السطور اللي بياخدها') }}</span></dd>
        </dl>
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('مين خده') }}</h2><span class="caption t-3">{{ $t('{0} مرة', [detail.promotion.used_count]) }}</span></div>
          <div class="panel-body flush">
            <p v-if="!detail.uses.length" class="p-row caption t-3">{{ $t('لسه محدش خده.') }}</p>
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
        <UiButton variant="primary" icon="edit" @click="openForm(detail.promotion)">{{ $t('تعديل') }}</UiButton>
        <UiButton variant="danger" icon="trash" :loading="busy === 'del'" @click="remove(detail.promotion)">{{ $t('حذف') }}</UiButton>
      </template>
    </UiDrawer>

    <UiModal :open="formOpen" :title="editing ? $t('تعديل العرض') : $t('عرض جديد')" width="720px" @close="formOpen = false">
      <div class="stack">
        <div class="form-grid">
          <UiField :label="$t('الكود')" required v-slot="x"><UiInput :id="x.id" v-model="form.code" mono :disabled="!!editing" /></UiField>
          <UiField :label="$t('الاسم اللي يظهر للعميل')" required v-slot="x"><UiInput :id="x.id" v-model="form.name" :placeholder="$t('عرض الجمعة')" /></UiField>
          <UiField :label="$t('نوع العرض')" v-slot="x"><UiSelect :id="x.id" v-model="form.kind" :options="kindOptions" /></UiField>
        </div>

        <div class="form-grid">
          <template v-if="form.kind === 'percent'">
            <UiField :label="$t('النسبة ٪')" required v-slot="x"><UiInput :id="x.id" v-model.number="form.value" type="number" min="1" max="100" step="0.5" /></UiField>
          </template>
          <template v-else-if="form.kind === 'amount'">
            <UiField :label="$t('المبلغ')" required v-slot="x"><UiInput :id="x.id" v-model.number="form.value" type="number" min="0" step="0.5" /></UiField>
          </template>
          <template v-else-if="form.kind === 'buy_x_get_y'">
            <UiField :label="$t('اشترِ')" required v-slot="x"><UiInput :id="x.id" v-model.number="form.buy_qty" type="number" min="1" /></UiField>
            <UiField :label="$t('خُد')" required v-slot="x"><UiInput :id="x.id" v-model.number="form.get_qty" type="number" min="1" /></UiField>
            <UiField :label="$t('خصم الهدية ٪')" :hint="$t('١٠٠٪ يعني ببلاش.')" v-slot="x"><UiInput :id="x.id" v-model.number="form.get_discount_pct" type="number" min="1" max="100" /></UiField>
          </template>
          <template v-else>
            <UiField :label="$t('عدد الباقة')" required v-slot="x"><UiInput :id="x.id" v-model.number="form.bundle_qty" type="number" min="2" /></UiField>
            <UiField :label="$t('سعر الباقة')" required v-slot="x"><UiInput :id="x.id" v-model.number="form.bundle_price" type="number" min="0" step="0.5" /></UiField>
          </template>
        </div>

        <UiField :label="$t('العرض على إيه')" v-slot="x"><UiSelect :id="x.id" v-model="form.scope" :options="scopeOptions" @update:model-value="form.scope_ids = []" /></UiField>
        <div v-if="form.scope === 'category' || form.scope === 'brand'" class="row wrap">
          <button v-for="o in scopeChoices" :key="o.id" type="button" class="chip" :class="{ on: form.scope_ids.includes(o.id) }" @click="toggleScope(o.id)">{{ o.name }}</button>
        </div>
        <template v-if="form.scope === 'product' || form.scope === 'variant'">
          <ItemPicker :exclude="form.scope_ids" @pick="pickScopeItem" />
          <div class="row wrap">
            <span v-for="s in scopePicked" :key="s.id" class="chip on" @click="toggleScope(s.id)">{{ s.name }} ✕</span>
          </div>
        </template>

        <div class="form-grid">
          <UiField :label="$t('أقل كمية')" v-slot="x"><UiInput :id="x.id" v-model="form.min_qty" type="number" min="0" /></UiField>
          <UiField :label="$t('أقل فاتورة')" v-slot="x"><UiInput :id="x.id" v-model="form.min_amount" type="number" min="0" /></UiField>
          <UiField :label="$t('يبدأ')" v-slot="x"><UiInput :id="x.id" v-model="form.starts_on" type="date" /></UiField>
          <UiField :label="$t('ينتهي')" v-slot="x"><UiInput :id="x.id" v-model="form.ends_on" type="date" /></UiField>
          <UiField :label="$t('من الساعة')" v-slot="x"><UiInput :id="x.id" v-model="form.time_from" type="time" /></UiField>
          <UiField :label="$t('لحد الساعة')" v-slot="x"><UiInput :id="x.id" v-model="form.time_to" type="time" /></UiField>
          <UiField :label="$t('الترتيب')" :hint="$t('الأقل بيتحسب الأول.')" v-slot="x"><UiInput :id="x.id" v-model.number="form.priority" type="number" min="0" /></UiField>
          <UiField :label="$t('عدد مرات الاستخدام')" :hint="$t('سيبها فاضية لو مفيش حد.')" v-slot="x"><UiInput :id="x.id" v-model="form.usage_limit" type="number" min="1" /></UiField>
          <UiField :label="$t('الحالة')" v-slot="x"><UiSelect :id="x.id" v-model="form.status" :options="statusOptions" /></UiField>
        </div>

        <UiField :label="$t('أيام الأسبوع')" :hint="$t('سيبها فاضية يعني كل يوم.')" v-slot="x">
          <div class="row wrap" :id="x.id">
            <button v-for="(d, i) in DAYS" :key="i" type="button" class="chip" :class="{ on: form.days.includes(i) }" @click="toggleDay(i)">{{ d }}</button>
          </div>
        </UiField>
        <UiField :label="$t('الفروع')" :hint="$t('سيبها فاضية يعني كل الفروع.')" v-slot="x">
          <div class="row wrap" :id="x.id">
            <button v-for="b in branches" :key="b.id" type="button" class="chip" :class="{ on: form.branch_ids.includes(b.id) }" @click="toggleBranch(b.id)">{{ b.name }}</button>
          </div>
        </UiField>
        <UiField v-if="tierChoices.length" :label="$t('لمستويات')" :hint="$t('سيبها فاضية يعني كل العملاء.')" v-slot="x">
          <div class="row wrap" :id="x.id">
            <button v-for="tr in tierChoices" :key="tr.key" type="button" class="chip" :class="{ on: form.tiers.includes(tr.key) }" @click="toggleTier(tr.key)">{{ tr.name }}</button>
          </div>
        </UiField>
        <UiField :label="$t('يشتغل فين')" v-slot="x">
          <div class="row">
            <UiSwitch :model-value="form.channels.includes('pos')" :label="$t('على الكاشير')" @update:model-value="(v: boolean) => toggleChannel('pos', v)" />
            <UiSwitch :model-value="form.channels.includes('online')" :label="$t('في التطبيق')" @update:model-value="(v: boolean) => toggleChannel('online', v)" />
          </div>
        </UiField>
        <UiSwitch v-model="form.exclusive" :label="$t('لما يشتغل، مفيش عرض تاني ياخد من نفس السطور')" />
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
import ItemPicker from '../components/ItemPicker.vue';
import { UiBadge, UiButton, UiDrawer, UiEmpty, UiField, UiInput, UiModal, UiPagination, UiSelect, UiSwitch, UiTable, UiTabs, confirm, fmtDate, fmtMoney, fmtNum, fmtRel, toast } from '../../ui';
import { api, errText, qs as query } from '../../api';
import { can, hasModule, me } from '../session';
import { t } from '../../i18n';

const SCOPE: Record<string, string> = { all: t('كل الأصناف'), category: t('تصنيف'), brand: t('ماركة'), product: t('منتجات'), variant: t('أصناف محددة') };
const CHANNELS: Record<string, string> = { pos: t('الكاشير'), online: t('التطبيق') };
const DAYS = [t('الأحد'), t('الاتنين'), t('التلات'), t('الأربع'), t('الخميس'), t('الجمعة'), t('السبت')];

const tab = ref('live');
const items = ref<any[]>([]); const total = ref(0); const loading = ref(true); const busy = ref('');
const limit = 50; const offset = ref(0);
const detail = ref<any>(null); const formOpen = ref(false); const editing = ref<any>(null);
const categories = ref<any[]>([]); const brands = ref<any[]>([]); const branches = ref<any[]>([]); const tierChoices = ref<any[]>([]);
const scopePicked = ref<{ id: string; name: string }[]>([]);
const blank = () => ({
  code: '', name: '', kind: 'percent', scope: 'all', scope_ids: [] as string[],
  value: 10, buy_qty: 2, get_qty: 1, get_discount_pct: 100, bundle_qty: 3, bundle_price: 100,
  min_qty: '', min_amount: '', starts_on: '', ends_on: '', time_from: '', time_to: '',
  days: [] as number[], branch_ids: [] as string[], channels: ['pos', 'online'], tiers: [] as string[], priority: 100,
  exclusive: false, usage_limit: '', status: 'active',
});
const form = reactive<any>(blank());

const currency = computed(() => me.value?.tenant.currency || 'EGP');
const canManage = computed(() => can('promotion.manage'));
const tabs = computed(() => [{ key: 'live', label: t('شغّال دلوقتي') }, { key: 'active', label: t('مفعّل') }, { key: 'paused', label: t('موقوف') }, { key: '', label: t('الكل') }]);
const kindOptions = computed(() => [
  { value: 'percent', label: t('خصم نسبة') }, { value: 'amount', label: t('خصم مبلغ') },
  { value: 'buy_x_get_y', label: t('اشترِ واحصل') }, { value: 'bundle', label: t('باقة بسعر') },
]);
const scopeOptions = computed(() => Object.entries(SCOPE).map(([value, label]) => ({ value, label })));
const statusOptions = computed(() => [{ value: 'active', label: t('مفعّل') }, { value: 'paused', label: t('موقوف') }]);
const scopeChoices = computed(() => (form.scope === 'category' ? categories.value : form.scope === 'brand' ? brands.value : []));
const formValid = computed(() => {
  if (form.code.trim().length < 2 || form.name.trim().length < 2 || !form.channels.length) return false;
  if (form.scope !== 'all' && !form.scope_ids.length) return false;
  if (form.kind === 'percent') return Number(form.value) > 0 && Number(form.value) <= 100;
  if (form.kind === 'amount') return Number(form.value) > 0;
  if (form.kind === 'buy_x_get_y') return Number(form.buy_qty) > 0 && Number(form.get_qty) > 0;
  return Number(form.bundle_qty) > 1 && Number(form.bundle_price) >= 0;
});
const columns = computed(() => [
  { key: 'name', label: t('العرض') },
  { key: 'label', label: t('بيعمل إيه'), width: '190px' },
  { key: 'scope', label: t('على'), width: '140px' },
  { key: 'window', label: t('المدة') },
  { key: 'used_count', label: t('الاستخدام'), width: '150px' },
  { key: 'status', label: t('الحالة'), width: '120px' },
]);

function windowText(p: any) {
  const bits: string[] = [];
  if (p.starts_at || p.ends_at) bits.push(`${p.starts_at ? fmtDate(p.starts_at) : '—'} → ${p.ends_at ? fmtDate(p.ends_at) : '—'}`);
  if (p.days?.length) bits.push(p.days.map((d: number) => DAYS[d]).join('، '));
  if (p.time_from && p.time_to) bits.push(`${String(p.time_from).slice(0, 5)}–${String(p.time_to).slice(0, 5)}`);
  if (p.branch_ids?.length) bits.push(t('{0} فرع', [p.branch_ids.length]));
  return bits.join(' · ') || t('طول الوقت');
}
function scopeNames(p: any) {
  const all = [...categories.value, ...brands.value];
  const names = (p.scope_ids || []).map((id: string) => all.find((x) => x.id === id)?.name).filter(Boolean);
  return names.length ? names.join('، ') : t('{0} عنصر', [p.scope_ids.length]);
}
const toggleIn = (arr: any[], v: any) => { const i = arr.indexOf(v); if (i < 0) arr.push(v); else arr.splice(i, 1); };
function toggleScope(id: string) { toggleIn(form.scope_ids, id); scopePicked.value = scopePicked.value.filter((s) => form.scope_ids.includes(s.id)); }
function toggleDay(i: number) { toggleIn(form.days, i); }
function toggleBranch(id: string) { toggleIn(form.branch_ids, id); }
function toggleTier(key: string) { toggleIn(form.tiers, key); }
function toggleChannel(ch: string, on: boolean) {
  const i = form.channels.indexOf(ch);
  if (on && i < 0) form.channels.push(ch);
  if (!on && i >= 0 && form.channels.length > 1) form.channels.splice(i, 1);
}
function pickScopeItem(item: any) {
  const id = form.scope === 'product' ? item.product_id : item.variant_id;
  if (form.scope_ids.includes(id)) return;
  form.scope_ids.push(id);
  scopePicked.value.push({ id, name: item.variant_name ? `${item.name} — ${item.variant_name}` : item.name });
}

async function reload() {
  loading.value = true;
  try {
    const p: any = { limit, offset: offset.value };
    if (tab.value === 'live') p.live = true; else if (tab.value) p.status = tab.value;
    const r = await api.get('/api/v1/promotions' + query(p));
    items.value = r.items; total.value = r.total;
  } catch (e) { toast.error(errText(e)); } finally { loading.value = false; }
}
async function openDetail(r: any) {
  try { detail.value = await api.get(`/api/v1/promotions/${r.id}`); } catch (e) { toast.error(errText(e)); }
}
function openForm(p?: any) {
  editing.value = p || null;
  scopePicked.value = [];
  Object.assign(form, blank());
  if (p) {
    Object.assign(form, {
      code: p.code, name: p.name, kind: p.kind, scope: p.scope, scope_ids: [...(p.scope_ids || [])],
      value: p.value === null ? 10 : Number(p.value),
      buy_qty: p.buy_qty ?? 2, get_qty: p.get_qty ?? 1, get_discount_pct: p.get_discount_pct === null ? 100 : Number(p.get_discount_pct),
      bundle_qty: p.bundle_qty ?? 3, bundle_price: p.bundle_price === null ? 100 : Number(p.bundle_price),
      min_qty: p.min_qty ?? '', min_amount: p.min_amount ?? '',
      starts_on: p.starts_at ? String(p.starts_at).slice(0, 10) : '', ends_on: p.ends_at ? String(p.ends_at).slice(0, 10) : '',
      time_from: p.time_from ? String(p.time_from).slice(0, 5) : '', time_to: p.time_to ? String(p.time_to).slice(0, 5) : '',
      days: [...(p.days || [])], branch_ids: [...(p.branch_ids || [])], channels: [...(p.channels || ['pos', 'online'])], tiers: [...(p.tiers || [])],
      priority: p.priority, exclusive: p.exclusive, usage_limit: p.usage_limit ?? '', status: p.status,
    });
  }
  formOpen.value = true;
}
function payload() {
  const nz = (v: any) => (String(v).trim() === '' ? null : Number(v));
  return {
    code: form.code.trim(), name: form.name.trim(), kind: form.kind, scope: form.scope, scope_ids: form.scope_ids,
    value: form.kind === 'percent' || form.kind === 'amount' ? Number(form.value) : null,
    buy_qty: form.kind === 'buy_x_get_y' ? Number(form.buy_qty) : null,
    get_qty: form.kind === 'buy_x_get_y' ? Number(form.get_qty) : null,
    get_discount_pct: form.kind === 'buy_x_get_y' ? Number(form.get_discount_pct) : null,
    bundle_qty: form.kind === 'bundle' ? Number(form.bundle_qty) : null,
    bundle_price: form.kind === 'bundle' ? Number(form.bundle_price) : null,
    min_qty: nz(form.min_qty), min_amount: nz(form.min_amount),
    starts_at: form.starts_on ? new Date(`${form.starts_on}T00:00:00`).toISOString() : null,
    ends_at: form.ends_on ? new Date(`${form.ends_on}T23:59:59`).toISOString() : null,
    days: form.days, time_from: form.time_from || null, time_to: form.time_to || null,
    branch_ids: form.branch_ids, channels: form.channels, tiers: form.tiers,
    priority: Number(form.priority) || 100, exclusive: form.exclusive,
    usage_limit: nz(form.usage_limit), status: form.status, note: null,
  };
}
async function save() {
  busy.value = 'save';
  try {
    if (editing.value) await api.patch(`/api/v1/promotions/${editing.value.id}`, payload());
    else await api.post('/api/v1/promotions', payload());
    formOpen.value = false; detail.value = null; toast.success(t('اتحفظ')); await reload();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function remove(p: any) {
  if (!(await confirm({ title: t('حذف العرض'), message: t('لو حد خده قبل كده هيتوقف بدل ما يتمسح، عشان الفواتير تفضل مفهومة.'), confirmLabel: t('احذف'), danger: true }))) return;
  busy.value = 'del';
  try { const r = await api.del(`/api/v1/promotions/${p.id}`); detail.value = null; toast.success(r.paused ? t('اتوقف') : t('اتمسح')); await reload(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function loadMeta() {
  try {
    const [meta, br] = await Promise.all([api.get('/api/v1/catalog/meta'), api.get('/api/v1/branches')]);
    categories.value = meta.categories; brands.value = meta.brands; branches.value = br.branches || [];
  } catch { /* the form still works without the chips */ }
  // tier-only offers need the tiers the shop named; without the programme there is nothing to pick from
  if (hasModule('loyalty')) {
    try { tierChoices.value = (await api.get('/api/v1/loyalty')).tiers || []; } catch { tierChoices.value = []; }
  }
}
watch(tab, () => { offset.value = 0; reload(); });
reload(); loadMeta();
</script>
