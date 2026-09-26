<template>
  <div class="stack lg">
    <PageHeader :title="$t('الأتمتة')" :description="$t('قواعد المحل بيكتبها لنفسه: لو حصل كذا، اعمل كذا. وكل قاعدة بتشوف مين هتلمسه قبل ما تلمسه، ومابتلمسش حد مرتين.')">
      <template #actions>
        <UiButton v-if="canManage" variant="primary" icon="plus" @click="openNew">{{ $t('قاعدة جديدة') }}</UiButton>
      </template>
    </PageHeader>

    <UiAlert v-if="!items.length && !loading" tone="info" :title="$t('ابدأ بواحدة')">
      {{ $t('أشهر تلاتة: عميل غاب 60 يوم ← ابعتله كوبون · بعد الشراء بيومين ← اسأله رأيه · صنف هيخلص خلال أسبوع ← نبّه المسؤول.') }}
    </UiAlert>

    <section class="panel">
      <div class="panel-body flush">
        <UiTable :columns="columns" :rows="items" :loading="loading" row-key="id" clickable @row-click="(r: any) => open(r)">
          <template #cell-name="{ row }">
            <span class="stack" style="gap:0">
              <strong class="sm">{{ row.name }}</strong>
              <span class="caption t-3 mono ltr">{{ row.code }}</span>
            </span>
          </template>
          <template #cell-trigger="{ row }"><span class="sm">{{ triggerName(row.trigger) }}</span></template>
          <template #cell-action="{ row }"><span class="sm">{{ ACTION_AR[row.action] || row.action }}</span></template>
          <template #cell-fired_count="{ row }">
            <span class="stack" style="gap:0;text-align:end">
              <span class="num">{{ fmtNum(row.done_count) }}</span>
              <span v-if="row.last_run_at" class="caption t-3">{{ fmtRel(row.last_run_at) }}</span>
            </span>
          </template>
          <template #cell-status="{ row }">
            <UiBadge :tone="row.status === 'active' ? 'success' : 'neutral'" dot>{{ row.status === 'active' ? $t('شغالة') : $t('واقفة') }}</UiBadge>
          </template>
          <template #empty><UiEmpty icon="modules" :title="$t('مفيش قواعد')" :text="$t('القاعدة بتشتغل كل ساعة لوحدها، وتقدر تجربها قبل ما تشغّلها.')" /></template>
        </UiTable>
      </div>
    </section>

    <UiDrawer :open="!!detail" :title="detail?.name || ''" :subtitle="detail?.code || ''" width="620px" @close="detail = null">
      <div v-if="detail" class="stack lg">
        <div class="row">
          <UiBadge :tone="detail.status === 'active' ? 'success' : 'neutral'" dot>{{ detail.status === 'active' ? $t('شغالة') : $t('واقفة') }}</UiBadge>
          <span class="caption t-3">{{ $t('اشتغلت {0} مرة · نفّذت {1}', [detail.run_count, detail.fired_count]) }}</span>
        </div>
        <dl class="kv">
          <dt>{{ $t('لو') }}</dt><dd>{{ triggerName(detail.trigger) }}</dd>
          <dt>{{ $t('اعمل') }}</dt><dd>{{ ACTION_AR[detail.action] || detail.action }}</dd>
          <dt>{{ $t('مايتكررش قبل') }}</dt><dd>{{ detail.cooldown_days ? $t('{0} يوم', [detail.cooldown_days]) : $t('مرة واحدة بس، للأبد') }}</dd>
          <dt>{{ $t('أقصى عدد في المرة') }}</dt><dd class="num">{{ detail.max_per_run }}</dd>
        </dl>
        <div class="row wrap">
          <UiButton icon="search" :loading="busy === 'preview'" @click="preview">{{ $t('مين هتلمسه دلوقتي؟') }}</UiButton>
          <UiButton v-if="canManage" variant="primary" icon="play" :loading="busy === 'run'" @click="runNow">{{ $t('شغّلها دلوقتي') }}</UiButton>
          <UiButton v-if="canManage" icon="edit" @click="openEdit(detail)">{{ $t('تعديل') }}</UiButton>
          <UiButton v-if="canManage" variant="danger" icon="trash" @click="drop(detail)">{{ $t('حذف') }}</UiButton>
        </div>
        <UiAlert v-if="previewOut" :tone="previewOut.fired ? 'info' : 'neutral'" :title="$t('لقيت {0} · هتنفّذ على {1}', [previewOut.found, previewOut.fired])">
          <div class="stack sm-gap">
            <span v-for="(r, i) in previewOut.results.slice(0, 10)" :key="i" class="caption">
              {{ r.subject }} — {{ r.outcome === 'would' ? $t('هتتنفذ') : r.detail }}
            </span>
          </div>
        </UiAlert>
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('اللي حصل') }}</h2></div>
          <div class="panel-body flush">
            <UiEmpty v-if="!runs.length" icon="activity" :title="$t('لسه ماعملتش حاجة')" />
            <div v-for="r in runs" :key="r.id" class="p-row">
              <span class="stack grow" style="gap:0;min-width:0">
                <strong class="sm truncate">{{ r.subject_label || r.subject_type }}</strong>
                <span class="caption t-3">{{ fmtDate(r.at, true) }}<template v-if="r.detail"> · {{ r.detail }}</template></span>
              </span>
              <UiBadge :tone="r.outcome === 'done' ? 'success' : r.outcome === 'failed' ? 'danger' : 'neutral'">{{ OUTCOME[r.outcome] }}</UiBadge>
            </div>
          </div>
        </section>
      </div>
    </UiDrawer>

    <UiModal :open="formOpen" :title="editing ? $t('تعديل القاعدة') : $t('قاعدة جديدة')" width="680px" @close="formOpen = false">
      <div class="stack">
        <div class="form-grid">
          <UiField :label="$t('الاسم')" required v-slot="x"><UiInput :id="x.id" v-model="form.name" :placeholder="$t('رجّع العميل الغايب')" /></UiField>
          <UiField :label="$t('الكود')" required v-slot="x"><UiInput :id="x.id" v-model="form.code" mono dir="ltr" :disabled="!!editing" /></UiField>
        </div>

        <UiField :label="$t('لو حصل')" required v-slot="x">
          <UiSelect :id="x.id" v-model="form.trigger" :options="triggerOptions" />
        </UiField>
        <div v-if="triggerParams.length" class="form-grid">
          <UiField v-for="k in triggerParams" :key="k" :label="PARAM_AR[k] || k" v-slot="x">
            <UiInput :id="x.id" v-model.number="form.params[k]" type="number" min="0" />
          </UiField>
        </div>

        <UiField :label="$t('اعمل')" required v-slot="x">
          <UiSelect :id="x.id" v-model="form.action" :options="actionOptions" />
        </UiField>
        <template v-if="form.action === 'whatsapp'">
          <UiField :label="$t('نص الرسالة')" required :hint="$t('تقدر تكتب {اسم} وهيتحط مكانه اسم العميل.')" v-slot="x">
            <UiTextarea :id="x.id" v-model="form.action_params.text" :rows="3" :placeholder="$t('وحشتنا يا {اسم}! عندك خصم مستنيك لو عدّيت الأسبوع ده.')" />
          </UiField>
        </template>
        <template v-else-if="form.action === 'coupon'">
          <div class="form-grid">
            <UiField :label="$t('نوع الخصم')" v-slot="x"><UiSelect :id="x.id" v-model="form.action_params.kind" :options="[{ value: 'percent', label: $t('نسبة %') }, { value: 'amount', label: $t('مبلغ') }]" /></UiField>
            <UiField :label="$t('القيمة')" v-slot="x"><UiInput :id="x.id" v-model.number="form.action_params.value" type="number" min="1" /></UiField>
            <UiField :label="$t('صالح كام يوم')" v-slot="x"><UiInput :id="x.id" v-model.number="form.action_params.days" type="number" min="1" /></UiField>
            <UiField :label="$t('أقل فاتورة')" v-slot="x"><UiInput :id="x.id" v-model.number="form.action_params.min_order" type="number" min="0" /></UiField>
          </div>
        </template>
        <template v-else-if="form.action === 'points'">
          <UiField :label="$t('كام نقطة')" v-slot="x"><UiInput :id="x.id" v-model.number="form.action_params.points" type="number" min="1" /></UiField>
        </template>
        <template v-else-if="form.action === 'tag'">
          <UiField :label="$t('الوسم')" v-slot="x"><UiInput :id="x.id" v-model="form.action_params.tag" :placeholder="$t('غايب')" /></UiField>
        </template>
        <template v-else>
          <div class="form-grid">
            <UiField :label="$t('عنوان التنبيه')" v-slot="x"><UiInput :id="x.id" v-model="form.action_params.title" /></UiField>
            <UiField :label="$t('نص التنبيه')" v-slot="x"><UiInput :id="x.id" v-model="form.action_params.text" /></UiField>
          </div>
        </template>

        <div class="form-grid">
          <UiField :label="$t('مايتكررش على نفس الشخص قبل')" :hint="$t('صفر = مرة واحدة بس، للأبد.')" v-slot="x">
            <UiInput :id="x.id" v-model.number="form.cooldown_days" type="number" min="0" />
          </UiField>
          <UiField :label="$t('أقصى عدد في المرة الواحدة')" :hint="$t('حاجز أمان: قاعدة غلط مش هتبعت لبلد كاملة.')" v-slot="x">
            <UiInput :id="x.id" v-model.number="form.max_per_run" type="number" min="1" max="500" />
          </UiField>
        </div>
        <UiSwitch v-model="form.active" :label="$t('شغّالة')" :hint="$t('القواعد بتتراجع كل ساعة. سيبها واقفة لحد ما تجرّبها.')" />
      </div>
      <template #footer>
        <UiButton variant="primary" :loading="busy === 'save'" :disabled="!formValid" @click="save">{{ $t('حفظ') }}</UiButton>
        <UiButton variant="ghost" @click="formOpen = false">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiAlert, UiBadge, UiButton, UiDrawer, UiEmpty, UiField, UiInput, UiModal, UiSelect, UiSwitch, UiTable, UiTextarea, confirm, fmtDate, fmtNum, fmtRel, toast } from '../../ui';
import { api, errText } from '../../api';
import { can } from '../session';
import { t } from '../../i18n';

const ACTION_AR: Record<string, string> = { whatsapp: t('ابعت واتساب'), coupon: t('اديله كوبون'), points: t('اديله نقط'), notify: t('نبّه الموظفين'), tag: t('حطله وسم') };
const OUTCOME: Record<string, string> = { done: t('اتعملت'), skipped: t('اتخطت'), failed: t('فشلت') };
const PARAM_AR: Record<string, string> = {
  days: t('عدد الأيام'), hours: t('عدد الساعات'), amount: t('المبلغ'), min_spent: t('أقل إجمالي شراء'),
  min_total: t('أقل قيمة فاتورة'), sessions_left: t('الجلسات الفاضلة'),
};

const items = ref<any[]>([]); const runs = ref<any[]>([]); const meta = ref<any>(null);
const loading = ref(true); const busy = ref(''); const detail = ref<any>(null);
const formOpen = ref(false); const editing = ref<any>(null); const previewOut = ref<any>(null);
const form = reactive<any>({ code: '', name: '', trigger: 'customer_quiet', params: {} as any, action: 'notify', action_params: {} as any, cooldown_days: 0, max_per_run: 25, active: false });

const canManage = computed(() => can('settings.manage'));
const triggerOptions = computed(() => (meta.value?.triggers || []).map((x: any) => ({ value: x.key, label: x.available ? x.ar : `${x.ar} — ${t('الخاصية مقفولة')}`, disabled: !x.available })));
const actionOptions = computed(() => (meta.value?.actions || []).map((x: any) => ({ value: x.key, label: x.available ? ACTION_AR[x.key] : `${ACTION_AR[x.key]} — ${t('الخاصية مقفولة')}`, disabled: !x.available })));
const triggerParams = computed(() => (meta.value?.triggers || []).find((x: any) => x.key === form.trigger)?.params || []);
const formValid = computed(() => form.code.trim().length >= 2 && form.name.trim().length >= 2);
const columns = computed(() => [
  { key: 'name', label: t('القاعدة') },
  { key: 'trigger', label: t('لو'), width: '190px' },
  { key: 'action', label: t('اعمل'), width: '160px' },
  { key: 'fired_count', label: t('اتنفذت'), num: true, align: 'end' as const, width: '120px' },
  { key: 'status', label: t('الحالة'), width: '110px' },
]);
const triggerName = (k: string) => (meta.value?.triggers || []).find((x: any) => x.key === k)?.ar || k;

async function reload() {
  loading.value = true;
  try {
    meta.value = meta.value || (await api.get('/api/v1/automation/meta'));
    items.value = (await api.get('/api/v1/automation')).items;
  } catch (e) { toast.error(errText(e)); } finally { loading.value = false; }
}
async function open(r: any) {
  detail.value = r; previewOut.value = null;
  try { runs.value = (await api.get(`/api/v1/automation/${r.id}/runs?limit=30`)).items; } catch { runs.value = []; }
}
function openNew() {
  editing.value = null; previewOut.value = null;
  Object.assign(form, { code: `R${String(items.value.length + 1).padStart(2, '0')}`, name: '', trigger: 'customer_quiet', params: { days: 60 }, action: 'notify', action_params: {}, cooldown_days: 90, max_per_run: 25, active: false });
  formOpen.value = true;
}
function openEdit(r: any) {
  editing.value = r;
  Object.assign(form, {
    code: r.code, name: r.name, trigger: r.trigger, params: { ...(r.params || {}) },
    action: r.action, action_params: { ...(r.action_params || {}) },
    cooldown_days: r.cooldown_days, max_per_run: r.max_per_run, active: r.status === 'active',
  });
  formOpen.value = true;
}
async function save() {
  busy.value = 'save';
  try {
    const body = {
      code: form.code.trim(), name: form.name.trim(), trigger: form.trigger, params: form.params,
      action: form.action, action_params: form.action_params, branch_ids: [],
      cooldown_days: Number(form.cooldown_days) || 0, max_per_run: Number(form.max_per_run) || 25,
      status: form.active ? 'active' : 'paused',
    };
    if (editing.value) await api.put(`/api/v1/automation/${editing.value.id}`, body);
    else await api.post('/api/v1/automation', body);
    formOpen.value = false; detail.value = null; toast.success(t('اتحفظت')); await reload();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function preview() {
  busy.value = 'preview';
  try { previewOut.value = await api.post(`/api/v1/automation/${detail.value.id}/preview`, {}); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function runNow() {
  if (!(await confirm({ title: t('تشغّلها دلوقتي؟'), message: t('هتتنفذ فعلًا على اللي تلاقيه — جرّب «مين هتلمسه» الأول لو مش متأكد.'), confirmLabel: t('شغّلها') }))) return;
  busy.value = 'run';
  try {
    const r = await api.post(`/api/v1/automation/${detail.value.id}/run`, {});
    toast.success(t('اتنفذت على {0} من {1}', [r.fired, r.found]));
    previewOut.value = null;
    await open(detail.value); await reload();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function drop(r: any) {
  if (!(await confirm({ title: t('تحذف القاعدة دي؟'), message: t('سجل اللي عملته هيفضل موجود.'), danger: true }))) return;
  try { await api.del(`/api/v1/automation/${r.id}`); detail.value = null; await reload(); }
  catch (e) { toast.error(errText(e)); }
}
reload();
</script>
