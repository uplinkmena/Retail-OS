<template>
  <div class="stack lg">
    <PageHeader :title="$t('الأجهزة والأسعار')" :description="$t('كل جهاز بسعر الساعة للفردي والزوجي والمالتي. الوقت بيتحسب بالدقيقة ويتقرّب لفوق، وفيه أقل وقت بيتحاسب عليه.')">
      <template #actions><UiButton v-if="can('gaming.manage')" variant="primary" icon="plus" @click="edit(null)">{{ $t('جهاز جديد') }}</UiButton></template>
    </PageHeader>
    <section class="panel">
      <div class="panel-head"><h2>{{ $t('الأجهزة') }}</h2></div>
      <div class="panel-body flush">
        <p v-if="d && !d.devices.length" class="nf-none">{{ $t('ضيف أول جهاز.') }}</p>
        <ul class="tr-list">
          <li v-for="x in d?.devices || []" :key="x.id" class="tr-row">
            <span class="tr-main"><strong class="sm">{{ x.name }}</strong><span class="caption t-3">{{ $t('فردي {0}، زوجي {1}، مالتي {2} للساعة', [fmtNum(x.rates.single), fmtNum(x.rates.double), fmtNum(x.rates.multi)]) }}</span></span>
            <span v-if="x.status === 'maintenance'" class="tr-chip warn">{{ $t('صيانة') }}</span>
            <UiButton size="sm" variant="ghost" icon="edit" :aria-label="$t('تعديل {0}', [x.name])" @click="edit(x)" />
          </li>
        </ul>
      </div>
    </section>
    <section class="panel">
      <div class="panel-head"><h2>{{ $t('حساب الوقت') }}</h2></div>
      <div class="panel-body stack">
        <div class="tr-grid2">
          <UiField :label="$t('أقل وقت بيتحاسب عليه (دقيقة)')"><UiInput v-model="set.min_minutes" inputmode="numeric" /></UiField>
          <UiField :label="$t('التقريب لأقرب (دقيقة)')" :hint="$t('5 يعني 61 دقيقة تتحسب 65')"><UiInput v-model="set.round_to" inputmode="numeric" /></UiField>
        </div>
        <div><UiButton variant="primary" icon="check" :loading="busy" @click="saveSet">{{ $t('احفظ') }}</UiButton></div>
      </div>
    </section>
    <UiModal :open="!!f" :title="f?.id ? $t('تعديل الجهاز') : $t('جهاز جديد')" @close="f = null">
      <div v-if="f" class="stack">
        <div class="tr-grid2">
          <UiField :label="$t('الاسم')" required><UiInput v-model="f.name" placeholder="PS5 — 1" /></UiField>
          <UiField :label="$t('النوع')"><UiSelect v-model="f.kind" :options="[{ value: 'ps5', label: 'PlayStation 5' }, { value: 'ps4', label: 'PlayStation 4' }, { value: 'pc', label: $t('كمبيوتر') }, { value: 'vr', label: 'VR' }, { value: 'other', label: $t('تاني') }]" /></UiField>
          <UiField :label="$t('فردي للساعة')"><UiInput v-model="f.single" inputmode="decimal" /></UiField>
          <UiField :label="$t('زوجي للساعة')"><UiInput v-model="f.double" inputmode="decimal" /></UiField>
          <UiField :label="$t('مالتي للساعة')"><UiInput v-model="f.multi" inputmode="decimal" /></UiField>
        </div>
        <UiSwitch v-model="f.maint" :label="$t('في الصيانة')" />
      </div>
      <template #footer><UiButton variant="primary" icon="check" :loading="busy" :disabled="!f?.name?.trim()" @click="save">{{ $t('احفظ') }}</UiButton></template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiButton, UiField, UiInput, UiModal, UiSelect, UiSwitch, fmtNum, toast } from '../../ui';
import { api, errText } from '../../api';
import { can } from '../session';
import { t } from '../../i18n';
import { toNum } from '../contractors';
import '../nursery.css';
import '../trades.css';

/** The consoles and their hourly rates, and how time is counted. */
const d = ref<any>(null); const busy = ref(false); const f = ref<any>(null); const set = reactive({ min_minutes: '15', round_to: '5' });
async function load() { try { d.value = await api.get('/api/v1/gaming/board'); set.min_minutes = String(d.value.settings.min_minutes); set.round_to = String(d.value.settings.round_to); } catch (e) { toast.error(errText(e)); } }
function edit(x: any) { f.value = x ? { id: x.id, name: x.name, kind: x.kind, single: String(x.rates.single), double: String(x.rates.double), multi: String(x.rates.multi), maint: x.status === 'maintenance', sort: x.sort } : { id: null, name: '', kind: 'ps5', single: '40', double: '50', multi: '70', maint: false, sort: 0 }; }
async function save() {
  busy.value = true;
  const b = { name: f.value.name.trim(), kind: f.value.kind, rates: { single: toNum(f.value.single), double: toNum(f.value.double), multi: toNum(f.value.multi) }, status: f.value.maint ? 'maintenance' : 'active', sort: f.value.sort || 0 };
  try { if (f.value.id) await api.put(`/api/v1/gaming/devices/${f.value.id}`, b); else await api.post('/api/v1/gaming/devices', b); toast.success(t('اتحفظ')); f.value = null; await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
async function saveSet() {
  busy.value = true;
  try { await api.put('/api/v1/gaming/settings', { min_minutes: Math.round(toNum(set.min_minutes)), round_to: Math.max(1, Math.round(toNum(set.round_to))) }); toast.success(t('اتحفظ')); } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
onMounted(load);
</script>
