<template>
  <div class="stack lg">
    <PageHeader :title="$t('الصيانة')" :description="$t('تذكرة لكل جهاز: اللي دخل معاه، اللي العميل قاله، اللي الفني لقاه، والسعر اللي العميل وافق عليه قبل ما حد يفتحه.')">
      <template #actions>
        <UiButton v-if="canManage" variant="primary" icon="plus" @click="openNew">{{ $t('تذكرة جديدة') }}</UiButton>
        <UiButton v-if="hasModule('warranty')" to="/warranties" variant="outline" icon="shield_check">{{ $t('الضمانات') }}</UiButton>
      </template>
    </PageHeader>

    <div v-if="counts" class="grid auto-3">
      <UiStat :label="$t('شغل مفتوح')" :value="fmtNum(counts.open)" icon="tool" tone="primary" />
      <UiStat :label="$t('مستني موافقة العميل')" :value="fmtNum(counts.waiting)" icon="clock" :tone="counts.waiting ? 'warning' : 'neutral'" />
      <UiStat :label="$t('جاهز للتسليم')" :value="fmtNum(counts.ready)" icon="check" :tone="counts.ready ? 'success' : 'neutral'" />
    </div>

    <section class="panel">
      <UiTabs v-model="f.view" :tabs="tabs" />
      <div class="panel-body row wrap">
        <UiInput v-model="f.q" icon="search" :placeholder="$t('الاسم أو الجهاز أو الـIMEI')" style="max-width:280px" @enter="apply" />
        <UiButton icon="search" @click="apply">{{ $t('بحث') }}</UiButton>
      </div>
      <div class="panel-body flush">
        <UiTable :columns="columns" :rows="items" :loading="loading" row-key="id" clickable @row-click="(r: any) => $router.push(`/repairs/${r.id}`)">
          <template #cell-code="{ row }">
            <span class="stack" style="gap:0">
              <strong class="mono ltr" style="text-align:start">{{ row.code }}</strong>
              <span class="caption t-3">{{ fmtRel(row.created_at) }}</span>
            </span>
          </template>
          <template #cell-device="{ row }">
            <span class="stack" style="gap:0">
              <strong class="sm">{{ row.device }}</strong>
              <span class="caption t-3"><span v-if="row.imei" class="mono ltr">{{ row.imei }}</span><template v-else>{{ row.fault }}</template></span>
            </span>
          </template>
          <template #cell-customer_label="{ row }">
            <span class="stack" style="gap:0"><strong class="sm">{{ row.customer_label }}</strong><span class="caption t-3 mono ltr">{{ row.phone || '—' }}</span></span>
          </template>
          <template #cell-technician_name="{ row }"><span class="sm">{{ row.technician_name || '—' }}</span></template>
          <template #cell-amount="{ row }"><span class="num">{{ fmtMoney(Number(row.parts_total) + Number(row.labour_amount), currency) }}</span></template>
          <template #cell-status="{ row }"><UiBadge :tone="REPAIR_TONE[row.status]" dot>{{ REPAIR_STATUS[row.status] }}</UiBadge></template>
          <template #empty><UiEmpty icon="tool" :title="$t('مفيش تذاكر صيانة')" :text="$t('افتح تذكرة لما جهاز يدخل، واكتب كل اللي دخل معاه.')" /></template>
        </UiTable>
      </div>
      <div class="panel-foot">
        <span class="caption t-3">{{ $t('{0} تذكرة', [total]) }}</span>
        <UiPagination :offset="offset" :limit="limit" :count="items.length" :total="total" @change="(o: number) => { offset = o; reload(); }" />
      </div>
    </section>

    <UiModal :open="formOpen" :title="$t('تذكرة صيانة جديدة')" width="680px" @close="formOpen = false">
      <div class="stack">
        <div class="form-grid">
          <UiField v-if="branches.length > 1" :label="$t('الفرع')" v-slot="x"><UiSelect :id="x.id" v-model="form.branch_id" :options="branchOptions" /></UiField>
          <UiField :label="$t('الجهاز')" required v-slot="x"><UiInput :id="x.id" v-model="form.device" :placeholder="$t('iPhone 12 أسود')" /></UiField>
          <UiField :label="$t('الـIMEI / السيريال')" v-slot="x"><UiInput :id="x.id" v-model="form.imei" mono /></UiField>
          <UiField :label="$t('اسم العميل')" required v-slot="x"><UiInput :id="x.id" v-model="form.customer_label" /></UiField>
          <UiField :label="$t('التليفون')" v-slot="x"><UiInput :id="x.id" v-model="form.phone" type="tel" mono /></UiField>
          <UiField :label="$t('الفني')" v-slot="x"><UiSelect :id="x.id" v-model="form.technician_id" :options="staffOptions" /></UiField>
          <UiField :label="$t('الضمان بعد الإصلاح (يوم)')" v-slot="x"><UiInput :id="x.id" v-model.number="form.warranty_days" type="number" min="0" /></UiField>
        </div>
        <UiField :label="$t('العطل زي ما العميل قاله')" required v-slot="x"><UiTextarea :id="x.id" v-model="form.fault" :rows="2" /></UiField>
        <div class="form-grid">
          <UiField :label="$t('كلمة السر أو النقشة')" :hint="$t('زي ما العميل كتبها.')" v-slot="x"><UiInput :id="x.id" v-model="form.unlock_note" /></UiField>
          <UiField :label="$t('اللي دخل مع الجهاز')" :hint="$t('شاحن، جراب، شريحة…')" v-slot="x"><UiInput :id="x.id" v-model="form.accessories" /></UiField>
        </div>
      </div>
      <template #footer>
        <UiButton variant="primary" :loading="busy" :disabled="!formValid" @click="save">{{ $t('استلام الجهاز') }}</UiButton>
        <UiButton variant="ghost" @click="formOpen = false">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiBadge, UiButton, UiEmpty, UiField, UiInput, UiModal, UiPagination, UiSelect, UiStat, UiTable, UiTabs, UiTextarea, fmtMoney, fmtNum, fmtRel, toast } from '../../ui';
import { api, errText, qs as query } from '../../api';
import { can, hasModule, me } from '../session';
import { useQueryState } from '../../shell/useQuery';
import { t } from '../../i18n';
import { REPAIR_STATUS, REPAIR_TONE } from '../services';

const router = useRouter();
const f = useQueryState({ view: 'open', q: '' });
const items = ref<any[]>([]); const total = ref(0); const counts = ref<any>(null); const loading = ref(true); const busy = ref(false);
const limit = 50; const offset = ref(0);
const formOpen = ref(false); const branches = ref<any[]>([]); const staffList = ref<any[]>([]);
const form = reactive<any>({ branch_id: '', device: '', imei: '', customer_label: '', phone: '', fault: '', unlock_note: '', accessories: '', technician_id: '', warranty_days: 30 });

const currency = computed(() => me.value?.tenant.currency || 'EGP');
const canManage = computed(() => can('repair.manage'));
const branchOptions = computed(() => branches.value.map((b: any) => ({ value: b.id, label: b.name })));
const staffOptions = computed(() => [{ value: '', label: t('مش محدد') }, ...staffList.value.map((s: any) => ({ value: s.id, label: s.name }))]);
const formValid = computed(() => form.device.trim().length >= 2 && form.fault.trim().length >= 2 && form.customer_label.trim().length >= 2 && !!form.branch_id);
const tabs = computed(() => [
  { key: 'open', label: t('شغل مفتوح') },
  { key: 'waiting_approval', label: REPAIR_STATUS.waiting_approval },
  { key: 'ready', label: REPAIR_STATUS.ready },
  { key: 'delivered', label: REPAIR_STATUS.delivered },
  { key: '', label: t('الكل') },
]);
const columns = computed(() => [
  { key: 'code', label: t('التذكرة'), width: '120px' },
  { key: 'device', label: t('الجهاز') },
  { key: 'customer_label', label: t('العميل'), width: '170px' },
  { key: 'technician_name', label: t('الفني'), width: '120px' },
  { key: 'amount', label: t('المبلغ'), num: true, align: 'end' as const, width: '120px' },
  { key: 'status', label: t('الحالة'), width: '160px' },
]);

async function reload() {
  loading.value = true;
  try {
    const p: any = { q: f.value.q, limit, offset: offset.value };
    if (f.value.view === 'open') p.open = true; else if (f.value.view) p.status = f.value.view;
    const r = await api.get('/api/v1/repairs' + query(p));
    items.value = r.items; total.value = r.total; counts.value = r.counts;
  } catch (e) { toast.error(errText(e)); } finally { loading.value = false; }
}
function apply() { offset.value = 0; reload(); }
function openNew() {
  Object.assign(form, { branch_id: branches.value[0]?.id || '', device: '', imei: '', customer_label: '', phone: '', fault: '', unlock_note: '', accessories: '', technician_id: '', warranty_days: 30 });
  formOpen.value = true;
}
async function save() {
  busy.value = true;
  try {
    const r = await api.post('/api/v1/repairs', {
      branch_id: form.branch_id, device: form.device.trim(), fault: form.fault.trim(),
      customer_label: form.customer_label.trim(), phone: form.phone.trim() || null, imei: form.imei.trim() || null,
      unlock_note: form.unlock_note.trim() || null, accessories: form.accessories.trim() || null,
      technician_id: form.technician_id || null, warranty_days: Number(form.warranty_days) || 0,
    });
    formOpen.value = false; toast.success(t('التذكرة {0} اتفتحت', [r.repair.code]));
    router.push(`/repairs/${r.repair.id}`);
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
async function boot() {
  try { const b = await api.get('/api/v1/branches'); branches.value = b.branches || []; } catch { branches.value = []; }
  try { const u = await api.get('/api/v1/users?limit=100'); staffList.value = u.items || []; } catch { staffList.value = []; }
  await reload();
}
watch(() => f.value.view, () => { offset.value = 0; reload(); });
boot();
</script>
