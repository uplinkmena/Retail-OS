<template>
  <div class="stack lg">
    <PageHeader :title="$t('الأكشاك')" :description="$t('شاشات في الفرع العميل بيعرف منها السعر، أو بيطلب بنفسه ويستلم من الكاشير.')">
      <template #actions><UiButton v-if="can('branch.manage')" variant="primary" icon="plus" @click="form.open = true">{{ $t('كشك جديد') }}</UiButton></template>
    </PageHeader>

    <UiSecret v-if="minted" :secret="minted.link" :title="$t('الكود ده بيتعرض مرة واحدة')"
              :text="$t('افتح اللينك ده على شاشة الكشك مرة واحدة — بيحفظ الكود على الجهاز ويشيله من العنوان. لو ضاع، اعمل كشك جديد وألغِ ده.')" @acknowledge="minted = null" />

    <UiSkeleton v-if="loading" :lines="4" />
    <section v-else-if="d" class="panel">
      <div class="panel-body flush">
        <UiEmpty v-if="!d.devices.length" :title="$t('مفيش أكشاك لسه')" />
        <UiTable v-else :columns="cols" :rows="d.devices" row-key="id">
          <template #cell-name="{ row }"><span class="stack" style="gap:0"><strong>{{ row.name }}</strong><span class="caption t-3 mono ltr" style="text-align:start">{{ row.hint }}</span></span></template>
          <template #cell-mode="{ row }"><UiBadge tone="neutral">{{ row.mode === 'order' ? $t('سعر + طلب') : $t('سعر بس') }}</UiBadge></template>
          <template #cell-last="{ row }"><span class="sm t-3">{{ row.last_seen_at ? fmtDate(row.last_seen_at, true) : $t('مااشتغلش لسه') }}</span></template>
          <template #cell-status="{ row }"><UiBadge :tone="row.status === 'active' ? 'success' : 'danger'" dot>{{ row.status === 'active' ? $t('شغّال') : $t('ملغي') }}</UiBadge></template>
          <template #cell-act="{ row }"><UiButton v-if="row.status === 'active' && can('branch.manage')" size="sm" variant="ghost" :loading="busy === row.id" @click="revoke(row)">{{ $t('إلغاء') }}</UiButton></template>
        </UiTable>
      </div>
    </section>

    <UiDrawer :open="form.open" :title="$t('كشك جديد')" @close="form.open = false">
      <div class="stack">
        <UiField :label="$t('الاسم')" v-slot="x"><UiInput :id="x.id" v-model="form.name" :placeholder="$t('مثلاً: كشك المدخل')" /></UiField>
        <UiField :label="$t('الفرع')" v-slot="x"><UiSelect :id="x.id" v-model="form.branch_id" :options="(d?.branches || []).map((b: any) => ({ value: b.id, label: b.name }))" /></UiField>
        <UiField :label="$t('بيعمل إيه')" :hint="$t('«سعر + طلب» محتاج خاصية الطلب أونلاين. الطلب بيبقى استلام من الفرع والدفع على الكاشير.')" v-slot="x">
          <UiSelect :id="x.id" v-model="form.mode" :options="[{ value: 'price_check', label: $t('سعر بس') }, { value: 'order', label: $t('سعر + طلب') }]" />
        </UiField>
      </div>
      <template #footer>
        <UiButton variant="primary" :loading="busy === 'new'" :disabled="form.name.trim().length < 2 || !form.branch_id" @click="create">{{ $t('اعمل الكشك') }}</UiButton>
        <UiButton variant="ghost" @click="form.open = false">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiDrawer>
  </div>
</template>
<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiBadge, UiButton, UiDrawer, UiEmpty, UiField, UiInput, UiSecret, UiSelect, UiSkeleton, UiTable, confirm, fmtDate, toast } from '../../ui';
import { api, errText } from '../../api';
import { can } from '../session';
import { t } from '../../i18n';

const d = ref<any>(null); const loading = ref(true); const busy = ref(''); const minted = ref<any>(null);
const form = reactive({ open: false, name: '', branch_id: '', mode: 'price_check' });
const cols = [
  { key: 'name', label: t('الكشك') }, { key: 'mode', label: t('بيعمل إيه'), width: '130px' },
  { key: 'last', label: t('آخر ظهور'), width: '180px' }, { key: 'status', label: t('الحالة'), width: '110px' }, { key: 'act', label: '', width: '90px' },
];
async function load() {
  try { d.value = await api.get('/api/v1/kiosks'); if (!form.branch_id) form.branch_id = d.value.branches[0]?.id || ''; }
  catch (e) { toast.error(errText(e)); } finally { loading.value = false; }
}
async function create() {
  busy.value = 'new';
  try {
    const r = await api.post('/api/v1/kiosks', { name: form.name.trim(), branch_id: form.branch_id, mode: form.mode });
    minted.value = { link: `${location.origin}/kiosk?token=${encodeURIComponent(r.token)}` };
    form.open = false; form.name = ''; await load();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function revoke(row: any) {
  if (!(await confirm({ title: t('إلغاء الكشك؟'), message: t('الشاشة هتبطّل تشتغل من أول طلب جاي.'), danger: true }))) return;
  busy.value = row.id;
  try { await api.post(`/api/v1/kiosks/${row.id}/revoke`, {}); toast.success(t('اتلغى')); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
onMounted(load);
</script>
