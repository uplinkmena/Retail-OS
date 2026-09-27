<template>
  <div class="stack lg">
    <PageHeader :title="$t('الفاتورة الإلكترونية (ETA)')" :description="$t('نسخة مصلحة الضرائب من كل إيصال: إيه اللي اتبعت، إيه اللي اتقبل، وإيه اللي اترفض وليه.')">
      <template #actions>
        <UiButton v-if="can('settings.manage') && d && d.counts.queued" :loading="busy === 'submit'" @click="submitNow">{{ $t('ابعت اللي في الطابور') }}</UiButton>
      </template>
    </PageHeader>

    <UiSkeleton v-if="loading" :lines="6" />
    <template v-else-if="d">
      <UiAlert v-if="!d.settings.enabled" tone="warning" :title="$t('الإرسال لمصلحة الضرائب مقفول')">{{ $t('املا بيانات المنشأة تحت وشغّله. لحد ما يبقى فيه بيانات دخول حقيقية، الإيصالات بتتبعت لمزوّد تجريبي بيقبل كل حاجة — عشان تشوف الدورة كاملة قبل ما تتصل بالمنظومة.') }}</UiAlert>
      <UiAlert v-else-if="d.settings.missing.length" tone="warning" :title="$t('ناقص حاجات قبل ما يتبعت أي إيصال')">{{ d.settings.missing.join(' · ') }}</UiAlert>
      <UiAlert v-else-if="!d.settings.has_credentials" tone="info">{{ $t('شغّال على المزوّد التجريبي: كل إيصال بيتقبل برقم وهمي. حطّ بيانات الدخول لما توصلك من المنظومة.') }}</UiAlert>

      <div class="row" style="gap:8px;flex-wrap:wrap">
        <UiStat v-for="k in ['queued','submitted','accepted','rejected','skipped','failed']" :key="k" :label="STATUS[k]" :value="d.counts[k] || 0" :tone="k === 'accepted' ? 'success' : (k === 'rejected' || k === 'failed') ? 'danger' : k === 'skipped' ? 'warning' : 'neutral'" />
      </div>

      <section v-if="d.uncoded.length" class="panel">
        <div class="panel-head"><h2>{{ $t('أصناف من غير كود ضريبي') }}</h2><span class="caption t-3">{{ $t('إيصال فيه صنف من دول بيتعلّم «متخطّى» لحد ما الكود يتحط.') }}</span></div>
        <div class="panel-body flush">
          <UiTable :columns="codeCols" :rows="d.uncoded" row-key="id">
            <template #cell-name="{ row }"><strong>{{ row.name }}</strong><span v-if="row.sku" class="caption t-3 mono ltr"> · {{ row.sku }}</span></template>
            <template #cell-code="{ row }"><UiInput v-model="codes[row.id]" mono dir="ltr" placeholder="EG-123456789-ITEM / 6221..." /></template>
            <template #cell-type="{ row }"><UiSelect v-model="types[row.id]" :options="typeOptions" /></template>
          </UiTable>
          <div class="panel-body row"><UiButton variant="primary" :loading="busy === 'codes'" :disabled="!Object.values(codes).some(Boolean)" @click="saveCodes">{{ $t('احفظ الأكواد') }}</UiButton></div>
        </div>
      </section>

      <section class="panel">
        <div class="panel-head"><h2>{{ $t('الإيصالات') }}</h2><UiSelect v-model="f.status" :options="statusOptions" style="min-width:170px" @update:modelValue="load" /></div>
        <div class="panel-body flush">
          <UiEmpty v-if="!d.items.length" :title="$t('مفيش إيصالات هنا')" />
          <UiTable v-else :columns="cols" :rows="d.items" row-key="id" clickable @row-click="open">
            <template #cell-sale="{ row }"><strong class="mono ltr">{{ row.sale_number }}</strong><span class="caption t-3"> · {{ row.kind === 'return_receipt' ? $t('مرتجع') : $t('بيع') }}</span></template>
            <template #cell-total="{ row }"><span class="num">{{ fmtMoney(row.total, currency) }}</span></template>
            <template #cell-status="{ row }"><UiBadge :tone="TONE[row.status]" dot>{{ STATUS[row.status] }}</UiBadge></template>
            <template #cell-long_id="{ row }"><span class="mono ltr sm">{{ row.long_id || '—' }}</span></template>
            <template #cell-error="{ row }"><span class="sm t-bad">{{ row.error || '' }}</span></template>
            <template #cell-at="{ row }"><span class="sm t-3">{{ fmtDate(row.decided_at || row.submitted_at || row.built_at, true) }}</span></template>
          </UiTable>
        </div>
      </section>

      <section v-if="can('settings.manage')" class="panel">
        <div class="panel-head"><h2>{{ $t('بيانات المنشأة والاتصال') }}</h2></div>
        <div class="panel-body stack">
          <UiSwitch v-model="s.enabled" :label="$t('ابعت الإيصالات لمصلحة الضرائب')" />
          <div class="form-grid">
            <UiField :label="$t('البيئة')" v-slot="x"><UiSelect :id="x.id" v-model="s.environment" :options="[{ value: 'preprod', label: $t('تجريبية (preprod)') }, { value: 'prod', label: $t('حقيقية (prod)') }]" /></UiField>
            <UiField :label="$t('رقم التسجيل الضريبي (RIN)')" v-slot="x"><UiInput :id="x.id" v-model="s.seller.rin" mono dir="ltr" /></UiField>
            <UiField :label="$t('اسم المنشأة زي ما هو في المنظومة')" v-slot="x"><UiInput :id="x.id" v-model="s.seller.name" /></UiField>
            <UiField :label="$t('كود النشاط')" v-slot="x"><UiInput :id="x.id" v-model="s.activity_code" mono dir="ltr" placeholder="4711" /></UiField>
            <UiField :label="$t('كود الفرع في المنظومة')" v-slot="x"><UiInput :id="x.id" v-model="s.branch_code" mono dir="ltr" /></UiField>
            <UiField :label="$t('سيريال جهاز الـ POS المسجّل')" v-slot="x"><UiInput :id="x.id" v-model="s.pos_serial" mono dir="ltr" /></UiField>
            <UiField :label="$t('المحافظة')" v-slot="x"><UiInput :id="x.id" v-model="s.seller.governate" /></UiField>
            <UiField :label="$t('المدينة / المنطقة')" v-slot="x"><UiInput :id="x.id" v-model="s.seller.region_city" /></UiField>
            <UiField :label="$t('الشارع')" v-slot="x"><UiInput :id="x.id" v-model="s.seller.street" /></UiField>
            <UiField :label="$t('رقم المبنى')" v-slot="x"><UiInput :id="x.id" v-model="s.seller.building_number" mono dir="ltr" /></UiField>
            <UiField :label="$t('Client ID')" :hint="d.settings.has_credentials ? $t('محفوظ. سيبه فاضي عشان يفضل زي ما هو.') : ''" v-slot="x"><UiInput :id="x.id" v-model="clientId" type="password" dir="ltr" :placeholder="d.settings.has_credentials ? '••••••••' : ''" /></UiField>
            <UiField :label="$t('Client Secret')" v-slot="x"><UiInput :id="x.id" v-model="clientSecret" type="password" dir="ltr" :placeholder="d.settings.has_credentials ? '••••••••' : ''" /></UiField>
          </div>
          <div class="row"><UiButton variant="primary" :loading="busy === 'save'" @click="save">{{ $t('حفظ') }}</UiButton></div>
        </div>
      </section>
    </template>

    <UiDrawer :open="!!sel" :title="sel ? sel.sale_number : ''" :subtitle="sel ? STATUS[sel.status] : ''" width="640px" @close="sel = null">
      <div v-if="sel" class="stack">
        <UiAlert v-if="sel.error" :tone="sel.status === 'skipped' ? 'warning' : 'danger'">{{ sel.error }}</UiAlert>
        <dl class="kv">
          <dt>UUID</dt><dd class="mono ltr" style="word-break:break-all">{{ sel.receipt_uuid }}</dd>
          <dt v-if="sel.long_id">{{ $t('رقم المنظومة') }}</dt><dd v-if="sel.long_id" class="mono ltr">{{ sel.long_id }}</dd>
          <dt>{{ $t('المحاولات') }}</dt><dd>{{ sel.attempts }}</dd>
        </dl>
        <div v-if="can('settings.manage') && ['skipped','rejected','failed'].includes(sel.status)" class="row">
          <UiButton variant="primary" :loading="busy === 'retry'" @click="retry">{{ $t('ابنيه تاني وابعته') }}</UiButton>
        </div>
        <div class="stack sm-gap">
          <span class="label">{{ $t('سجل الإرسال') }}</span>
          <div v-for="(l, i) in sel.log" :key="i" class="caption t-3">{{ fmtDate(l.at, true) }} · {{ l.provider }}/{{ l.environment }} · {{ l.outcome }}<template v-if="l.http_status"> · HTTP {{ l.http_status }}</template></div>
        </div>
        <div class="stack sm-gap">
          <span class="label">{{ $t('المستند زي ما اتبعت') }}</span>
          <pre class="mono ltr sm" style="white-space:pre-wrap;word-break:break-all;background:var(--tile-2);padding:12px;border-radius:var(--r-md);margin:0;max-height:360px;overflow:auto">{{ JSON.stringify(sel.document, null, 2) }}</pre>
        </div>
      </div>
    </UiDrawer>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiAlert, UiBadge, UiButton, UiDrawer, UiEmpty, UiField, UiInput, UiSelect, UiSkeleton, UiStat, UiSwitch, UiTable, fmtDate, fmtMoney, toast } from '../../ui';
import { api, errText, qs as query } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';

const d = ref<any>(null); const loading = ref(true); const busy = ref(''); const sel = ref<any>(null);
const f = reactive({ status: '' });
const s = reactive<any>({ enabled: false, environment: 'preprod', activity_code: '', branch_code: '0', pos_serial: '', pos_os_version: 'linux', seller: { rin: '', name: '', country: 'EG', governate: '', region_city: '', street: '', building_number: '' } });
const clientId = ref(''); const clientSecret = ref('');
const codes = reactive<Record<string, string>>({}); const types = reactive<Record<string, string>>({});
const currency = computed(() => me.value?.tenant?.currency || 'EGP');

const STATUS: Record<string, string> = { queued: t('في الطابور'), submitted: t('اتبعت'), accepted: t('اتقبل'), rejected: t('اترفض'), skipped: t('متخطّى'), failed: t('فشل') };
const TONE: Record<string, string> = { queued: 'neutral', submitted: 'warning', accepted: 'success', rejected: 'danger', skipped: 'warning', failed: 'danger' };
const cols = [
  { key: 'sale', label: t('الفاتورة'), width: '170px' }, { key: 'total', label: t('الإجمالي'), width: '120px' }, { key: 'status', label: t('الحالة'), width: '120px' },
  { key: 'long_id', label: t('رقم المنظومة'), width: '200px' }, { key: 'error', label: t('السبب') }, { key: 'at', label: t('امتى'), width: '160px' },
];
const codeCols = [{ key: 'name', label: t('الصنف') }, { key: 'code', label: t('الكود'), width: '260px' }, { key: 'type', label: t('النوع'), width: '120px' }];
const typeOptions = [{ value: 'EGS', label: 'EGS' }, { value: 'GS1', label: 'GS1' }];
const statusOptions = computed(() => [{ value: '', label: t('الكل') }, ...Object.entries(STATUS).map(([value, label]) => ({ value, label }))]);

async function load() {
  loading.value = loading.value && !d.value;
  try {
    d.value = await api.get('/api/v1/einvoice' + query({ status: f.status || undefined, limit: 50 }));
    const { has_credentials, missing, ...rest } = d.value.settings; Object.assign(s, JSON.parse(JSON.stringify(rest)));
    for (const p of d.value.uncoded) if (!types[p.id]) types[p.id] = 'EGS';
  } catch (e) { toast.error(errText(e)); } finally { loading.value = false; }
}
async function open(row: any) { try { sel.value = await api.get(`/api/v1/einvoice/${row.id}`); } catch (e) { toast.error(errText(e)); } }
async function retry() {
  busy.value = 'retry';
  try { await api.post(`/api/v1/einvoice/${sel.value.id}/retry`, {}); sel.value = await api.get(`/api/v1/einvoice/${sel.value.id}`); toast.success(t('اتعاد')); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function submitNow() {
  busy.value = 'submit';
  try { const r = await api.post('/api/v1/einvoice/submit', {}); toast.success(t('اتبعت {0}', [r.sent])); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function saveCodes() {
  busy.value = 'codes';
  const items = Object.entries(codes).filter(([, v]) => v && v.trim()).map(([product_id, item_code]) => ({ product_id, item_code: item_code.trim(), item_code_type: types[product_id] || 'EGS' }));
  try { const r = await api.put('/api/v1/einvoice/item-codes', { items }); toast.success(t('اتحفظ {0} كود', [r.updated])); for (const it of items) delete codes[it.product_id]; await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function save() {
  busy.value = 'save';
  try { await api.put('/api/v1/einvoice/settings', { ...s, client_id: clientId.value || null, client_secret: clientSecret.value || null }); clientId.value = ''; clientSecret.value = ''; toast.success(t('اتحفظ')); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
onMounted(load);
</script>
