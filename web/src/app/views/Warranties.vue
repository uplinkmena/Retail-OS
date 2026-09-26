<template>
  <div class="stack lg">
    <PageHeader :title="$t('الضمانات')" :description="$t('كل ضمان بتاريخ بدايته ونهايته والرقم اللي اتغطى بيه — عشان «هو لسه في الضمان؟» يبقى ليها إجابة بتاريخ.')">
      <template #actions>
        <UiButton v-if="canManage" variant="primary" icon="plus" @click="formOpen = true">{{ $t('ضمان بإيدك') }}</UiButton>
        <UiButton v-if="hasModule('repairs')" to="/repairs" variant="outline" icon="tool">{{ $t('الصيانة') }}</UiButton>
      </template>
    </PageHeader>

    <section class="panel">
      <div class="panel-body row wrap">
        <UiInput v-model="check" icon="search" :placeholder="$t('امسح أو اكتب السيريال / رقم الضمان')" style="max-width:320px" @enter="runCheck" />
        <UiButton icon="shield_check" :loading="busy === 'check'" @click="runCheck">{{ $t('اتأكد من الضمان') }}</UiButton>
      </div>
      <div v-if="checked" class="panel-body">
        <UiAlert :tone="checked.covered ? 'success' : 'warning'" :title="checked.covered ? $t('لسه في الضمان') : $t('مش في الضمان')">
          <div v-if="checked.items.length" class="stack sm-gap">
            <span v-for="w in checked.items" :key="w.id" class="sm">
              <strong class="mono ltr">{{ w.code }}</strong> — {{ w.item_label }} · {{ $t('لحد {0}', [fmtDate(w.ends_on)]) }}
              <template v-if="Number(w.days_left) >= 0"> · {{ $t('فاضل {0} يوم', [w.days_left]) }}</template>
            </span>
          </div>
          <span v-else>{{ $t('مفيش ضمان مسجّل بالرقم ده.') }}</span>
        </UiAlert>
      </div>
    </section>

    <section class="panel">
      <UiTabs v-model="f.view" :tabs="tabs" />
      <div class="panel-body row wrap">
        <UiInput v-model="f.q" icon="search" :placeholder="$t('الصنف أو العميل أو السيريال')" style="max-width:280px" @enter="apply" />
        <UiButton icon="search" @click="apply">{{ $t('بحث') }}</UiButton>
      </div>
      <div class="panel-body flush">
        <UiTable :columns="columns" :rows="items" :loading="loading" row-key="id" clickable @row-click="(r: any) => (detail = r)">
          <template #cell-item_label="{ row }">
            <span class="stack" style="gap:0">
              <strong class="sm">{{ row.item_label }}</strong>
              <span class="caption t-3"><span v-if="row.serial" class="mono ltr">{{ row.serial }}</span><span v-else class="mono ltr">{{ row.code }}</span></span>
            </span>
          </template>
          <template #cell-customer="{ row }"><span class="sm">{{ row.customer_name || row.customer_label || '—' }}</span></template>
          <template #cell-source="{ row }"><span class="sm">{{ SOURCE[row.source] }}</span></template>
          <template #cell-ends_on="{ row }">
            <span class="stack" style="gap:0">
              <span class="sm">{{ fmtDate(row.ends_on) }}</span>
              <span class="caption" :class="Number(row.days_left) < 0 ? 't-3' : Number(row.days_left) <= 14 ? 't-bad' : 't-3'">
                {{ Number(row.days_left) < 0 ? $t('انتهى') : $t('فاضل {0} يوم', [row.days_left]) }}
              </span>
            </span>
          </template>
          <template #cell-status="{ row }"><UiBadge :tone="TONE[row.status]" dot>{{ STATUS[row.status] }}</UiBadge></template>
          <template #empty><UiEmpty icon="shield_check" :title="$t('مفيش ضمانات')" :text="$t('الضمان بيتعمل لوحده مع بيع صنف ليه ضمان، ومع تسليم أي صيانة عليها ضمان.')" /></template>
        </UiTable>
      </div>
      <div class="panel-foot">
        <span class="caption t-3">{{ $t('{0} ضمان', [total]) }}</span>
        <UiPagination :offset="offset" :limit="limit" :count="items.length" :total="total" @change="(o: number) => { offset = o; reload(); }" />
      </div>
    </section>

    <UiDrawer :open="!!detail" :title="detail?.item_label || ''" :subtitle="detail?.code || ''" width="560px" @close="detail = null">
      <div v-if="detail" class="stack lg">
        <UiBadge :tone="TONE[detail.status]" dot>{{ STATUS[detail.status] }}</UiBadge>
        <dl class="kv">
          <dt>{{ $t('الرقم التسلسلي') }}</dt><dd class="mono ltr">{{ detail.serial || '—' }}</dd>
          <dt>{{ $t('العميل') }}</dt><dd>{{ detail.customer_name || detail.customer_label || '—' }}</dd>
          <dt>{{ $t('المصدر') }}</dt><dd>{{ SOURCE[detail.source] }}</dd>
          <dt>{{ $t('من') }}</dt><dd>{{ fmtDate(detail.starts_on) }}</dd>
          <dt>{{ $t('لحد') }}</dt><dd>{{ fmtDate(detail.ends_on) }}</dd>
          <template v-if="detail.terms"><dt>{{ $t('الشروط') }}</dt><dd>{{ detail.terms }}</dd></template>
        </dl>
      </div>
      <template v-if="detail && canManage" #footer>
        <UiButton v-if="detail.status === 'active'" icon="check" @click="setStatus('claimed')">{{ $t('اتستخدم') }}</UiButton>
        <UiButton v-if="detail.status === 'active'" variant="danger" icon="ban" @click="setStatus('void')">{{ $t('إلغاء الضمان') }}</UiButton>
      </template>
    </UiDrawer>

    <UiModal :open="formOpen" :title="$t('ضمان بإيدك')" @close="formOpen = false">
      <div class="stack">
        <div class="form-grid">
          <UiField :label="$t('الصنف أو الجهاز')" required v-slot="x"><UiInput :id="x.id" v-model="form.item_label" /></UiField>
          <UiField :label="$t('الرقم التسلسلي')" v-slot="x"><UiInput :id="x.id" v-model="form.serial" mono /></UiField>
          <UiField :label="$t('اسم العميل')" v-slot="x"><UiInput :id="x.id" v-model="form.customer_label" /></UiField>
          <UiField :label="$t('التليفون')" v-slot="x"><UiInput :id="x.id" v-model="form.phone" type="tel" mono /></UiField>
          <UiField :label="$t('المدة بالشهور')" required v-slot="x"><UiInput :id="x.id" v-model.number="form.months" type="number" min="1" /></UiField>
          <UiField :label="$t('يبدأ من')" v-slot="x"><UiInput :id="x.id" v-model="form.starts_on" type="date" /></UiField>
        </div>
        <UiField :label="$t('الشروط')" v-slot="x"><UiTextarea :id="x.id" v-model="form.terms" :rows="2" /></UiField>
      </div>
      <template #footer>
        <UiButton variant="primary" :loading="busy === 'save'" :disabled="form.item_label.trim().length < 2" @click="save">{{ $t('إصدار الضمان') }}</UiButton>
        <UiButton variant="ghost" @click="formOpen = false">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiAlert, UiBadge, UiButton, UiDrawer, UiEmpty, UiField, UiInput, UiModal, UiPagination, UiTable, UiTabs, UiTextarea, fmtDate, toast } from '../../ui';
import { api, errText, qs as query } from '../../api';
import { can, hasModule } from '../session';
import { useQueryState } from '../../shell/useQuery';
import { t } from '../../i18n';

const STATUS: Record<string, string> = { active: t('ساري'), expired: t('انتهى'), void: t('ملغي'), claimed: t('اتستخدم') };
const TONE: Record<string, any> = { active: 'success', expired: 'neutral', void: 'danger', claimed: 'info' };
const SOURCE: Record<string, string> = { sale: t('من بيع'), repair: t('من صيانة'), manual: t('بإيدك') };

const f = useQueryState({ view: 'active', q: '' });
const items = ref<any[]>([]); const total = ref(0); const loading = ref(true); const busy = ref('');
const limit = 50; const offset = ref(0);
const detail = ref<any>(null); const formOpen = ref(false);
const check = ref(''); const checked = ref<any>(null);
const form = reactive<any>({ item_label: '', serial: '', customer_label: '', phone: '', months: 12, starts_on: '', terms: '' });

const canManage = computed(() => can('warranty.manage'));
const tabs = computed(() => [
  { key: 'active', label: STATUS.active },
  { key: 'ending', label: t('بيخلص قريب') },
  { key: 'expired', label: STATUS.expired },
  { key: '', label: t('الكل') },
]);
const columns = computed(() => [
  { key: 'item_label', label: t('الصنف') },
  { key: 'customer', label: t('العميل'), width: '170px' },
  { key: 'source', label: t('المصدر'), width: '110px' },
  { key: 'ends_on', label: t('ينتهي'), width: '150px' },
  { key: 'status', label: t('الحالة'), width: '110px' },
]);

async function reload() {
  loading.value = true;
  try {
    const p: any = { q: f.value.q, limit, offset: offset.value };
    if (f.value.view === 'ending') { p.ending_days = 30; } else if (f.value.view) p.status = f.value.view;
    const r = await api.get('/api/v1/warranties' + query(p));
    items.value = r.items; total.value = r.total;
  } catch (e) { toast.error(errText(e)); } finally { loading.value = false; }
}
function apply() { offset.value = 0; reload(); }
async function runCheck() {
  if (!check.value.trim()) return;
  busy.value = 'check';
  try { checked.value = await api.get('/api/v1/warranties/check' + query({ serial: check.value.trim() })); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function save() {
  busy.value = 'save';
  try {
    await api.post('/api/v1/warranties', {
      item_label: form.item_label.trim(), serial: form.serial.trim() || null,
      customer_label: form.customer_label.trim() || null, phone: form.phone.trim() || null,
      months: Number(form.months) || 12, starts_on: form.starts_on || null, terms: form.terms.trim() || null,
    });
    formOpen.value = false; toast.success(t('اتسجل')); await reload();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function setStatus(status: string) {
  try { await api.post(`/api/v1/warranties/${detail.value.id}/status`, { status }); detail.value = null; toast.success(t('اتحدّث')); await reload(); }
  catch (e) { toast.error(errText(e)); }
}
watch(() => f.value.view, () => { offset.value = 0; reload(); });
reload();
</script>
