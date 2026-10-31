<template>
  <div class="stack lg">
    <PageHeader :title="$t('إعداد قطع الغيار')" :description="$t('سعر الميكانيكي، والعربيات اللي المحل بيبيع لها.')" />
    <UiSkeleton v-if="!d" :lines="8" />
    <template v-else>
      <section class="panel">
        <div class="panel-head"><h2>{{ $t('سعر الميكانيكي') }}</h2><span class="caption t-3">{{ $t('{0} ميكانيكي متسجل', [d.mechanics]) }}</span></div>
        <div class="panel-body stack">
          <p class="sm t-2" style="margin:0">{{ $t('الميكانيكي بياخد خصم ثابت على سعر البيع، بيطلع لوحده أول ما تختاره في الفاتورة، ويقدر يشتري على الحساب لحد مبلغ. تعمل العميل ميكانيكي من «دوّر على قطعة» أو من صفحة العملاء.') }}</p>
          <div class="row" style="gap:10px;align-items:flex-end;flex-wrap:wrap">
            <UiField :label="$t('الخصم %')" v-slot="x" style="max-width:160px"><UiInput :id="x.id" v-model="pct" type="number" min="0" max="60" dir="ltr" :disabled="!can('parts.manage')" /></UiField>
            <span class="sm t-2 pst-ex">{{ $t('قطعة بـ1000 بتطلع له بـ{0}', [fmtNum(1000 * (1 - (Number(pct) || 0) / 100))]) }}</span>
            <span class="grow"></span>
            <UiButton v-if="can('parts.manage')" variant="primary" icon="check" :loading="busy === 'pct'" :disabled="Number(pct) === d.settings.mechanic_pct" @click="savePct">{{ $t('حفظ') }}</UiButton>
          </div>
          <p class="caption t-3" style="margin:0">{{ $t('عايز سعر مختلف لقطعة معينة؟ عدّله من «الجملة وقوائم الأسعار» ← سعر الميكانيكي.') }}</p>
        </div>
      </section>

      <section class="panel">
        <div class="panel-head"><h2>{{ $t('العربيات') }}</h2><UiButton v-if="can('parts.manage')" size="sm" variant="outline" icon="plus" @click="openVehicle()">{{ $t('موديل') }}</UiButton></div>
        <div class="panel-body flush">
          <div v-for="m in byMake" :key="m.make" class="pst-make">
            <h3 class="pf-gh">{{ m.make }}<span class="caption t-3">{{ m.items.length }}</span></h3>
            <ul class="blx">
              <li v-for="v in m.items" :key="v.id" class="pst-row">
                <span class="grow sm">{{ v.model }}<span v-if="v.engine" class="t-3"> {{ v.engine }}</span></span>
                <span class="num sm t-2">{{ v.year_from }}–{{ v.year_to }}</span>
                <span class="caption" :class="v.parts ? 't-2' : 't-3'" style="min-width:72px;text-align:end">{{ v.parts ? $t('{0} قطعة', [v.parts]) : $t('مفيش قطع') }}</span>
                <UiButton v-if="can('parts.manage')" size="sm" variant="ghost" icon="edit" :aria-label="$t('عدّل {0}', [`${v.make} ${v.model}`])" @click="openVehicle(v)" />
              </li>
            </ul>
          </div>
        </div>
      </section>
    </template>

    <UiModal :open="vOpen" :title="vf.id ? $t('عدّل الموديل') : $t('موديل جديد')" size="sm" @close="vOpen = false">
      <div class="stack">
        <UiField :label="$t('الماركة')" v-slot="x"><UiInput :id="x.id" v-model="vf.make" list="pst-makes" :placeholder="$t('هيونداي')" /></UiField>
        <datalist id="pst-makes"><option v-for="m in byMake" :key="m.make" :value="m.make" /></datalist>
        <UiField :label="$t('الموديل')" v-slot="x"><UiInput :id="x.id" v-model="vf.model" :placeholder="$t('فيرنا')" /></UiField>
        <div class="form-grid">
          <UiField :label="$t('من سنة')" v-slot="x"><UiInput :id="x.id" v-model="vf.year_from" type="number" dir="ltr" /></UiField>
          <UiField :label="$t('لحد سنة')" v-slot="x"><UiInput :id="x.id" v-model="vf.year_to" type="number" dir="ltr" /></UiField>
        </div>
        <UiField :label="$t('الموتور')" :hint="$t('اختياري — لو نفس الموديل له أكتر من موتور')" v-slot="x"><UiInput :id="x.id" v-model="vf.engine" dir="ltr" placeholder="1.6" /></UiField>
      </div>
      <template #footer>
        <UiButton v-if="vf.id" variant="ghost" icon="trash" @click="archiveVehicle">{{ $t('شيله') }}</UiButton>
        <span class="grow"></span>
        <UiButton variant="primary" icon="check" :disabled="!vOk" :loading="busy === 'v'" @click="saveVehicle">{{ $t('حفظ') }}</UiButton>
      </template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiButton, UiField, UiInput, UiModal, UiSkeleton, confirm, fmtNum, toast } from '../../ui';
import { api, errText } from '../../api';
import { can } from '../session';
import { t } from '../../i18n';
import '../books.css';
import '../parts.css';

/** The mechanic's cut, and the shop's car list — the makes, models and years the finder offers. */
const d = ref<any>(null); const busy = ref(''); const pct = ref('10');
async function load() { try { d.value = await api.get('/api/v1/parts/setup'); pct.value = String(d.value.settings.mechanic_pct); } catch (e) { toast.error(errText(e)); } }
const byMake = computed(() => {
  const by = new Map<string, any[]>();
  for (const v of d.value?.vehicles || []) (by.get(v.make) || by.set(v.make, []).get(v.make)!).push(v);
  return [...by].map(([make, items]) => ({ make, items }));
});
async function savePct() {
  busy.value = 'pct';
  try { await api.put('/api/v1/parts/settings', { mechanic_pct: Number(pct.value) || 0 }); toast.success(t('اتحفظ')); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
const vOpen = ref(false); const vf = reactive<any>({});
function openVehicle(v?: any) { Object.assign(vf, v ? { id: v.id, make: v.make, model: v.model, year_from: String(v.year_from), year_to: String(v.year_to), engine: v.engine || '' } : { id: '', make: '', model: '', year_from: '', year_to: String(new Date().getFullYear()), engine: '' }); vOpen.value = true; }
const vOk = computed(() => vf.make?.trim() && vf.model?.trim() && Number(vf.year_from) >= 1950 && Number(vf.year_to) >= Number(vf.year_from));
async function saveVehicle(status: any = 'active') {
  busy.value = 'v';
  const body = { make: vf.make.trim(), model: vf.model.trim(), year_from: Number(vf.year_from), year_to: Number(vf.year_to), engine: vf.engine.trim() || null, status: typeof status === 'string' ? status : 'active' };
  try { if (vf.id) await api.put(`/api/v1/parts/vehicles/${vf.id}`, body); else await api.post('/api/v1/parts/vehicles', body); vOpen.value = false; toast.success(t('اتحفظ')); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function archiveVehicle() {
  if (!(await confirm({ title: t('تشيل الموديل ده؟'), message: t('مش هيظهر في اختيار العربية، والقطع المربوطة بيه بتفضل زي ما هي.'), danger: true, confirmLabel: t('شيله'), cancelLabel: t('سيبه') }))) return;
  await saveVehicle('archived');
}
onMounted(load);
</script>
<style>
.pf-gh{display:flex;align-items:baseline;gap:8px;margin:0;padding:12px 18px 6px;font-size:var(--fs-sm);font-weight:600;color:var(--ink-2)}
.pst-make + .pst-make{border-top:1px solid var(--line)}
.pst-row{display:flex;align-items:center;gap:14px;padding:6px 18px;min-height:44px}
.pst-ex{padding-bottom:10px}
</style>
