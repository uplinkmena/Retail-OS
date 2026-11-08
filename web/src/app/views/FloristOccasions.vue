<template>
  <div class="stack lg">
    <PageHeader :title="$t('مناسبات العملاء')" :description="$t('عيد جواز، عيد ميلاد، تخرّج: المناسبة بتظهر في لوحة التوصيلات قبلها بكام يوم، وتفكّر العميل بيها على واتساب.')">
      <template #actions><UiButton v-if="can('florist.order')" variant="primary" icon="plus" @click="openNew">{{ $t('مناسبة جديدة') }}</UiButton></template>
    </PageHeader>
    <section class="panel">
      <UiSkeleton v-if="!d" :lines="6" style="padding:18px" />
      <UiEmpty v-else-if="!d.all.length" icon="calendar" :title="$t('لسه مفيش مناسبات')" :text="$t('لما عميل يطلب ورد لمناسبة بتتكرر كل سنة، سجّلها هنا.')" />
      <ul v-else class="tr-list">
        <li v-for="x in d.all" :key="x.id" class="tr-row">
          <span class="tr-main"><strong class="sm">{{ x.title }}</strong><span class="caption t-3">{{ x.customer_name }}<template v-if="x.customer_phone">، <span dir="ltr">{{ x.customer_phone }}</span></template></span></span>
          <span class="sm">{{ x.day }} {{ MONTHS()[x.month - 1] }}</span>
          <span v-if="soon(x) != null" class="tr-chip warn">{{ soon(x) === 0 ? $t('النهارده') : $t('بعد {0} يوم', [soon(x)]) }}</span>
          <UiButton v-if="can('florist.order')" size="sm" variant="ghost" icon="trash" :aria-label="$t('شيل {0}', [x.title])" @click="archive(x)" />
        </li>
      </ul>
    </section>
    <UiModal :open="newOpen" :title="$t('مناسبة جديدة')" @close="newOpen = false">
      <div class="stack">
        <UiField :label="$t('العميل')" required>
          <div v-if="cust" class="tr-sum" style="align-items:center"><strong>{{ cust.name }}</strong><UiButton size="sm" variant="ghost" icon="close" :aria-label="$t('غيّر')" @click="cust = null" /></div>
          <UiInput v-else v-model="q" icon="search" :placeholder="$t('دوّر بالاسم أو الموبايل')" @update:model-value="find" />
        </UiField>
        <div v-if="!cust && found.length" class="tr-list qe-found"><button v-for="c in found" :key="c.id" type="button" class="tr-row link qe-pick" @click="cust = c; found = []"><span class="grow sm">{{ c.name }}</span><span class="caption t-3" dir="ltr">{{ c.phone }}</span></button></div>
        <UiField :label="$t('المناسبة')" required><UiInput v-model="f.title" :placeholder="$t('عيد جواز مدام منى')" /></UiField>
        <div class="tr-grid2">
          <UiField :label="$t('اليوم')"><UiInput v-model="f.day" inputmode="numeric" /></UiField>
          <UiField :label="$t('الشهر')"><UiSelect v-model="f.month" :options="MONTHS().map((m, i) => ({ value: i + 1, label: m }))" /></UiField>
        </div>
      </div>
      <template #footer><UiButton variant="primary" icon="check" :loading="busy" :disabled="!cust || f.title.trim().length < 2 || !Number(f.day)" @click="save">{{ $t('احفظ') }}</UiButton></template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiButton, UiEmpty, UiField, UiInput, UiModal, UiSelect, UiSkeleton, confirm, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { can } from '../session';
import { t } from '../../i18n';
import { MONTHS } from '../florist';
import '../nursery.css';
import '../trades.css';

/** Customers' occasions, every year: listed by date, the ones coming soon marked. */
const d = ref<any>(null); const newOpen = ref(false); const busy = ref(false); const q = ref(''); const found = ref<any[]>([]); const cust = ref<any>(null);
const f = reactive<any>({ title: '', day: '', month: new Date().getMonth() + 1 });
async function load() { try { d.value = await api.get('/api/v1/florist/occasions'); } catch (e) { toast.error(errText(e)); } }
const soon = (x: any) => d.value?.upcoming.find((u: any) => u.id === x.id)?.days_left ?? null;
let ft: any = null;
function find() { clearTimeout(ft); ft = setTimeout(async () => { if (q.value.trim().length < 2) { found.value = []; return; } try { found.value = (await api.get('/api/v1/customers' + qs({ q: q.value.trim(), limit: 8 }))).items; } catch { found.value = []; } }, 250); }
function openNew() { newOpen.value = true; cust.value = null; Object.assign(f, { title: '', day: '', month: new Date().getMonth() + 1 }); }
async function save() {
  busy.value = true;
  try { await api.post('/api/v1/florist/occasions', { customer_id: cust.value.id, title: f.title.trim(), day: Number(f.day), month: Number(f.month) }); toast.success(t('اتحفظت')); newOpen.value = false; await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
async function archive(x: any) {
  if (!(await confirm({ title: t('تشيل «{0}»؟', [x.title]), confirmLabel: t('شيلها'), danger: true }))) return;
  try { await api.put(`/api/v1/florist/occasions/${x.id}`, { customer_id: x.customer_id, title: x.title, day: x.day, month: x.month, status: 'archived' }); await load(); } catch (e) { toast.error(errText(e)); }
}
onMounted(load);
</script>
<style>
.qe-found{border:1px solid var(--line);border-radius:var(--r-2);max-height:240px;overflow:auto}
.qe-pick{width:100%;background:none;border:0;font:inherit;text-align:start}
</style>
