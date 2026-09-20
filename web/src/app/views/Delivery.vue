<template>
  <div class="stack lg">
    <PageHeader :title="$t('الطلبات والتوصيل')" :description="$t('بتوصّل فين وبكام، وإمتى المحل بيستقبل طلبات. المناطق دي هي اللي بيختار منها العميل في التطبيق.')">
      <template #actions>
        <UiButton to="/orders" variant="outline" icon="cart">{{ $t('الطلبات') }}</UiButton>
        <UiButton v-if="canManage && hasModule('delivery')" variant="primary" icon="plus" @click="openZone()">{{ $t('منطقة جديدة') }}</UiButton>
      </template>
    </PageHeader>

    <section class="panel">
      <div class="panel-head"><h2>{{ $t('استقبال الطلبات') }}</h2></div>
      <div class="panel-body stack lg">
        <UiSwitch v-model="s.accepting" :label="$t('المحل بيستقبل طلبات دلوقتي')" :hint="$t('لو قفلتها، التطبيق هيقول للعميل إن الطلبات واقفة دلوقتي.')" :disabled="!canManage" />
        <UiSwitch v-model="s.auto_confirm" :label="$t('أكّد الطلبات تلقائيًا')" :hint="$t('التأكيد بيحجز البضاعة على الطلب. سيبها مقفولة لو بتحب تراجع كل طلب بنفسك.')" :disabled="!canManage" />
        <div class="form-grid">
          <UiField :label="$t('أقل طلب')" :hint="$t('أقل مبلغ بضاعة قبل ما العميل يقدر يكمّل. صفر = مفيش حد.')" v-slot="x">
            <UiInput :id="x.id" v-model.number="s.min_order" type="number" min="0" inputmode="decimal" :disabled="!canManage" />
          </UiField>
          <UiField :label="$t('وقت التجهيز للاستلام (دقيقة)')" v-slot="x">
            <UiInput :id="x.id" v-model.number="s.pickup_minutes" type="number" min="5" :disabled="!canManage" />
          </UiField>
          <UiField :label="$t('وقت التوصيل (دقيقة)')" :hint="$t('بيتستخدم للمناطق اللي مالهاش وقت خاص بيها.')" v-slot="x">
            <UiInput :id="x.id" v-model.number="s.delivery_minutes" type="number" min="5" :disabled="!canManage" />
          </UiField>
        </div>
        <UiButton v-if="canManage" class="self-start" variant="primary" :loading="busy === 'settings'" @click="saveSettings">{{ $t('حفظ') }}</UiButton>
      </div>
    </section>

    <section v-if="hasModule('delivery')" class="panel">
      <div class="panel-head"><h2>{{ $t('مناطق التوصيل') }}</h2><span class="caption t-3">{{ $t('{0} منطقة', [zones.length]) }}</span></div>
      <div class="panel-body flush">
        <UiTable :columns="columns" :rows="zones" :loading="loading" row-key="id" :clickable="canManage" @row-click="(z: any) => canManage && openZone(z)">
          <template #cell-name="{ row }">
            <span class="stack" style="gap:0">
              <strong class="sm">{{ row.name }}</strong>
              <span class="caption t-3">{{ row.branch_name || $t('كل الفروع') }}<template v-if="row.eta_minutes"> · {{ $t('{0} دقيقة', [row.eta_minutes]) }}</template></span>
            </span>
          </template>
          <template #cell-fee="{ row }"><span class="num">{{ fmtMoney(row.fee, currency) }}</span></template>
          <template #cell-min_order="{ row }"><span class="num">{{ Number(row.min_order) > 0 ? fmtMoney(row.min_order, currency) : '—' }}</span></template>
          <template #cell-free_over="{ row }"><span class="num">{{ row.free_over === null ? '—' : fmtMoney(row.free_over, currency) }}</span></template>
          <template #cell-orders="{ row }"><span class="num">{{ fmtNum(row.orders) }}</span></template>
          <template #cell-status="{ row }"><UiBadge :tone="row.status === 'active' ? 'success' : 'neutral'" dot>{{ row.status === 'active' ? $t('شغّالة') : $t('موقوفة') }}</UiBadge></template>
          <template #empty><UiEmpty icon="truck" :title="$t('مفيش مناطق')" :text="$t('ضيف المناطق اللي بتوصّلها ورسوم كل واحدة، والعميل هيختار منها.')" /></template>
        </UiTable>
      </div>
    </section>
    <UiAlert v-else tone="info" :title="$t('التوصيل مش مفعّل')">{{ $t('فعّل خاصية «التوصيل والمناديب» من صفحة الخصائص عشان تحدد مناطق ورسوم.') }}</UiAlert>

    <UiModal :open="zoneOpen" :title="editing?.id ? $t('تعديل منطقة') : $t('منطقة جديدة')" size="sm" @close="zoneOpen = false">
      <div class="stack">
        <UiField :label="$t('اسم المنطقة')" required v-slot="x"><UiInput :id="x.id" v-model="form.name" :placeholder="$t('المعادي')" /></UiField>
        <div class="form-grid">
          <UiField :label="$t('رسوم التوصيل')" required v-slot="x"><UiInput :id="x.id" v-model.number="form.fee" type="number" min="0" inputmode="decimal" /></UiField>
          <UiField :label="$t('أقل طلب')" v-slot="x"><UiInput :id="x.id" v-model.number="form.min_order" type="number" min="0" inputmode="decimal" /></UiField>
          <UiField :label="$t('توصيل مجاني فوق')" :hint="$t('سيبها فاضية لو مفيش توصيل مجاني.')" v-slot="x"><UiInput :id="x.id" v-model="form.free_over" type="number" min="0" inputmode="decimal" /></UiField>
          <UiField :label="$t('الوقت المتوقع (دقيقة)')" v-slot="x"><UiInput :id="x.id" v-model="form.eta_minutes" type="number" min="5" /></UiField>
        </div>
        <UiField v-if="branches.length > 1" :label="$t('الفرع')" :hint="$t('سيبها «كل الفروع» لو أي فرع بيوصّل المنطقة دي.')" v-slot="x">
          <UiSelect :id="x.id" v-model="form.branch_id" :options="branchOptions" />
        </UiField>
        <UiField :label="$t('الحالة')" v-slot="x"><UiSelect :id="x.id" v-model="form.status" :options="statusOptions" /></UiField>
      </div>
      <template #footer>
        <UiButton variant="primary" :loading="busy === 'zone'" :disabled="form.name.trim().length < 2" @click="saveZone">{{ $t('حفظ') }}</UiButton>
        <UiButton v-if="editing?.id" variant="danger" :loading="busy === 'del'" @click="removeZone">{{ $t('حذف') }}</UiButton>
        <UiButton variant="ghost" @click="zoneOpen = false">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiAlert, UiBadge, UiButton, UiEmpty, UiField, UiInput, UiModal, UiSelect, UiSwitch, UiTable, confirm, fmtMoney, fmtNum, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, hasModule, me } from '../session';
import { t } from '../../i18n';

const zones = ref<any[]>([]); const branches = ref<any[]>([]); const loading = ref(true); const busy = ref('');
const s = reactive({ accepting: true, min_order: 0, pickup_minutes: 30, delivery_minutes: 60, auto_confirm: false });
const zoneOpen = ref(false); const editing = ref<any>(null);
const form = reactive<any>({ name: '', fee: 0, min_order: 0, free_over: '', eta_minutes: '', branch_id: '', status: 'active' });

const currency = computed(() => me.value?.tenant.currency || 'EGP');
const canManage = computed(() => can('settings.manage'));
const branchOptions = computed(() => [{ value: '', label: t('كل الفروع') }, ...branches.value.map((b) => ({ value: b.id, label: b.name }))]);
const statusOptions = computed(() => [{ value: 'active', label: t('شغّالة') }, { value: 'inactive', label: t('موقوفة') }]);
const columns = computed(() => [
  { key: 'name', label: t('المنطقة') },
  { key: 'fee', label: t('الرسوم'), num: true, align: 'end' as const, width: '120px' },
  { key: 'min_order', label: t('أقل طلب'), num: true, align: 'end' as const, width: '120px' },
  { key: 'free_over', label: t('مجاني فوق'), num: true, align: 'end' as const, width: '120px' },
  { key: 'orders', label: t('طلبات'), num: true, align: 'end' as const, width: '90px' },
  { key: 'status', label: t('الحالة'), width: '110px' },
]);

async function load() {
  loading.value = true;
  try {
    const [z, m] = await Promise.all([api.get('/api/v1/delivery-zones'), api.get('/api/v1/orders/meta').catch(() => null)]);
    zones.value = z.items;
    if (m) { branches.value = m.branches; Object.assign(s, m.settings); }
  } catch (e) { toast.error(errText(e)); } finally { loading.value = false; }
}
function openZone(z?: any) {
  editing.value = z || null;
  Object.assign(form, z
    ? { name: z.name, fee: Number(z.fee), min_order: Number(z.min_order), free_over: z.free_over === null ? '' : Number(z.free_over), eta_minutes: z.eta_minutes || '', branch_id: z.branch_id || '', status: z.status }
    : { name: '', fee: 0, min_order: 0, free_over: '', eta_minutes: '', branch_id: '', status: 'active' });
  zoneOpen.value = true;
}
function payload() {
  return {
    name: form.name.trim(), fee: Number(form.fee) || 0, min_order: Number(form.min_order) || 0,
    free_over: String(form.free_over).trim() === '' ? null : Number(form.free_over),
    eta_minutes: String(form.eta_minutes).trim() === '' ? null : Number(form.eta_minutes),
    branch_id: form.branch_id || null, status: form.status, sort: 0,
  };
}
async function saveZone() {
  busy.value = 'zone';
  try {
    if (editing.value?.id) await api.put(`/api/v1/delivery-zones/${editing.value.id}`, payload());
    else await api.post('/api/v1/delivery-zones', payload());
    zoneOpen.value = false; toast.success(t('اتحفظت')); await load();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function removeZone() {
  if (!(await confirm({ title: t('حذف المنطقة'), message: t('لو عليها طلبات قديمة هتتوقف بدل ما تتمسح، عشان الطلبات تفضل تقول راحت فين.'), confirmLabel: t('احذف'), danger: true }))) return;
  busy.value = 'del';
  try { const r = await api.del(`/api/v1/delivery-zones/${editing.value.id}`); zoneOpen.value = false; toast.success(r.deactivated ? t('اتوقفت') : t('اتمسحت')); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function saveSettings() {
  busy.value = 'settings';
  try { await api.put('/api/v1/settings/orders', { ...s, min_order: Number(s.min_order) || 0 }); toast.success(t('اتحفظت')); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
load();
</script>
