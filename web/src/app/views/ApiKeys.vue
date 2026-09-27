<template>
  <div class="stack lg">
    <PageHeader :title="$t('مفاتيح الـ API')" :description="$t('مفاتيح بتدي لبرنامج تاني يقرا من المحل ويكتب فيه حاجات محدودة — من غير ما يدخل بحساب موظف.')">
      <template #actions>
        <UiButton v-if="can('api.manage')" variant="primary" icon="plus" @click="openNew">{{ $t('مفتاح جديد') }}</UiButton>
      </template>
    </PageHeader>

    <UiSecret v-if="minted" :secret="minted" :title="$t('المفتاح بيتعرض مرة واحدة')"
              :text="$t('انسخه دلوقتي وحطّه في نظامك. مش محفوظ عندنا، ومش هيتعرض تاني — لو ضاع، اعمل واحد جديد وألغِ ده.')"
              @acknowledge="minted = ''" />

    <UiSkeleton v-if="loading" :lines="5" />
    <template v-else-if="d">
      <section class="panel">
        <div class="panel-head"><h2>{{ $t('المفاتيح') }}</h2></div>
        <div class="panel-body flush">
          <UiEmpty v-if="!d.keys.length" :title="$t('مفيش مفاتيح لسه')" :hint="$t('اعمل مفتاح واحد لكل نظام بيتكلم مع المحل، عشان تقدر تلغي واحد من غير ما توقّف الباقي.')" />
          <UiTable v-else :columns="cols" :rows="d.keys" row-key="id">
            <template #cell-name="{ row }">
              <span class="stack" style="gap:0">
                <strong>{{ row.name }}</strong>
                <span class="caption t-3 mono ltr">{{ row.hint }}</span>
              </span>
            </template>
            <template #cell-scopes="{ row }">
              <span class="row" style="gap:4px;flex-wrap:wrap">
                <UiBadge v-for="s in row.scopes" :key="s" tone="neutral">{{ scopeName(s) }}</UiBadge>
              </span>
            </template>
            <template #cell-branch="{ row }"><span class="sm">{{ row.branch_name || $t('كل الفروع') }}</span></template>
            <template #cell-acts_as="{ row }"><span class="sm">{{ row.acts_as_name || '—' }}</span></template>
            <template #cell-last_used_at="{ row }"><span class="sm t-3">{{ row.last_used_at ? fmtDate(row.last_used_at, true) : $t('مااتستخدمش') }}</span></template>
            <template #cell-status="{ row }">
              <UiBadge :tone="stateOf(row).tone" dot>{{ stateOf(row).label }}</UiBadge>
            </template>
            <template #cell-act="{ row }">
              <UiButton v-if="row.status === 'active' && can('api.manage')" size="sm" variant="ghost" :loading="busy === row.id" @click="revoke(row)">{{ $t('إلغاء') }}</UiButton>
            </template>
          </UiTable>
        </div>
      </section>

      <section class="panel">
        <div class="panel-head"><h2>{{ $t('إزاي بيتستخدم') }}</h2></div>
        <div class="panel-body stack">
          <p class="sm t-2">{{ $t('المفتاح بيتبعت في ترويسة Authorization. كل طلب بيكتب بيحتاج كمان ترويسة Idempotency-Key عشان لو الطلب اتعاد مايتعملش مرتين.') }}</p>
          <UiCopy :value="curl" block />
          <p class="caption t-3">{{ $t('الحد: {0} طلب في الدقيقة للمفتاح الواحد. إيصالات عدم التكرار بتتمسح بعد {1} يوم.', [d.rate.limit, d.receipts_kept_days]) }}</p>
        </div>
      </section>
    </template>

    <UiDrawer :open="form.open" :title="$t('مفتاح جديد')" :subtitle="$t('المفتاح بيقدر يعمل اللي إنت بتسمح بيه هنا وبس.')" @close="form.open = false">
      <div class="stack">
        <UiField :label="$t('الاسم')" :hint="$t('اسم النظام اللي هيستخدمه — عشان تعرف بعدين ده بتاع مين.')" v-slot="x">
          <UiInput :id="x.id" v-model="form.name" :placeholder="$t('مثلاً: موقع الشركة')" />
        </UiField>
        <div class="stack sm-gap">
          <span class="label">{{ $t('الصلاحيات') }}</span>
          <label v-for="s in d?.scopes || []" :key="s.key" class="row" style="gap:8px;align-items:flex-start">
            <input type="checkbox" :value="s.key" v-model="form.scopes" :disabled="!s.available" />
            <span class="stack" style="gap:0">
              <span>{{ s.ar }}</span>
              <span class="caption t-3 mono ltr">{{ s.key }}<template v-if="!s.available"> · {{ $t('الخاصية دي مقفولة في المحل') }}</template></span>
            </span>
          </label>
        </div>
        <div class="form-grid">
          <UiField :label="$t('الفرع')" :hint="$t('سيبه على كل الفروع لو النظام بيشتغل على المحل كله.')" v-slot="x">
            <UiSelect :id="x.id" v-model="form.branch_id" :options="branchOptions" />
          </UiField>
          <UiField :label="$t('بيشتغل باسم')" :hint="$t('اسم الموظف اللي الشغل هيتكتب باسمه. لو اتوقف، المفتاح بيقف معاه.')" v-slot="x">
            <UiSelect :id="x.id" v-model="form.acts_as_user_id" :options="staffOptions" />
          </UiField>
          <UiField :label="$t('ينتهي بعد')" v-slot="x">
            <UiSelect :id="x.id" v-model="form.expires" :options="expiryOptions" />
          </UiField>
        </div>
      </div>
      <template #footer>
        <UiButton variant="primary" :loading="busy === 'new'" :disabled="!form.name.trim() || !form.scopes.length" @click="create">{{ $t('اعمل المفتاح') }}</UiButton>
        <UiButton variant="ghost" @click="form.open = false">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiDrawer>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiBadge, UiButton, UiCopy, UiDrawer, UiEmpty, UiField, UiInput, UiSecret, UiSelect, UiSkeleton, UiTable, fmtDate, prompt, toast } from '../../ui';
import { api, errText } from '../../api';
import { can } from '../session';
import { t } from '../../i18n';

const d = ref<any>(null); const loading = ref(true); const busy = ref(''); const minted = ref('');
const form = reactive({ open: false, name: '', scopes: [] as string[], branch_id: '', acts_as_user_id: '', expires: '365' });

const cols = [
  { key: 'name', label: t('المفتاح') },
  { key: 'scopes', label: t('الصلاحيات') },
  { key: 'branch', label: t('الفرع'), width: '140px' },
  { key: 'acts_as', label: t('بيشتغل باسم'), width: '150px' },
  { key: 'last_used_at', label: t('آخر استخدام'), width: '170px' },
  { key: 'status', label: t('الحالة'), width: '120px' },
  { key: 'act', label: '', width: '90px' },
];
const expiryOptions = computed(() => [
  { value: '90', label: t('90 يوم') },
  { value: '365', label: t('سنة') },
  { value: '', label: t('مابينتهيش') },
]);
const branchOptions = computed(() => [{ value: '', label: t('كل الفروع') }, ...(d.value?.branches || []).map((b: any) => ({ value: b.id, label: b.name }))]);
const staffOptions = computed(() => (d.value?.staff || []).map((s: any) => ({ value: s.id, label: s.name })));
const scopeName = (k: string) => (d.value?.scopes || []).find((s: any) => s.key === k)?.ar || k;
const curl = computed(() => `curl -H "Authorization: Bearer rosk_live_..." ${location.origin}/api/public/v1/whoami`);

function stateOf(row: any) {
  if (row.status !== 'active') return { tone: 'danger', label: t('ملغي') };
  if (row.expires_at && new Date(row.expires_at) < new Date()) return { tone: 'warning', label: t('انتهى') };
  return { tone: 'success', label: t('شغّال') };
}

async function load() {
  loading.value = true;
  try { d.value = await api.get('/api/v1/api-keys'); }
  catch (e) { toast.error(errText(e)); } finally { loading.value = false; }
}
function openNew() {
  form.name = ''; form.scopes = []; form.branch_id = ''; form.expires = '365';
  form.acts_as_user_id = (d.value?.staff || [])[0]?.id || '';
  form.open = true;
}
async function create() {
  busy.value = 'new';
  try {
    const r = await api.post('/api/v1/api-keys', {
      name: form.name.trim(), scopes: form.scopes,
      branch_id: form.branch_id || null,
      acts_as_user_id: form.acts_as_user_id || null,
      expires_in_days: form.expires ? Number(form.expires) : null,
    });
    minted.value = r.secret; form.open = false;
    await load();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function revoke(row: any) {
  const reason = await prompt({ title: t('إلغاء المفتاح'), message: t('المفتاح هيبطّل يشتغل من أول طلب جاي. اكتب السبب عشان يتسجل.'), label: t('السبب'), danger: true });
  if (!reason) return;
  busy.value = row.id;
  try { await api.post(`/api/v1/api-keys/${row.id}/revoke`, { reason }); toast.success(t('اتلغى')); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
onMounted(load);
</script>
