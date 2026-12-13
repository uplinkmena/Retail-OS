<template>
  <div class="stack lg">
    <PageHeader :title="$t('إعدادات الحضور')" :description="$t('السماح في التأخير، الصورة مع كل بصمة، والحضور من الموبايل: من مكان المحل أو من الواي فاي بتاعه.')" />
    <UiSkeleton v-if="!d" :lines="8" />
    <template v-else>
      <section class="panel">
        <div class="panel-head"><h2>{{ $t('الحضور') }}</h2></div>
        <div class="panel-body stack">
          <div class="form-grid">
            <UiField :label="$t('دقايق السماح')" :hint="$t('اللي يتأخر أقل من كده مش بيتحسب متأخر')" v-slot="x"><UiInput :id="x.id" v-model.number="s.grace_minutes" type="number" min="0" max="120" inputmode="numeric" /></UiField>
          </div>
          <UiSwitch v-model="s.photo_on_punch" :label="$t('صورة مع كل بصمة')" :hint="$t('الكاميرا بتصوّر الموظف وقت ما يأكد، عشان تعرف مين اللي بصم بجد')" />
        </div>
      </section>

      <section class="panel">
        <div class="panel-head"><h2>{{ $t('الحضور من الموبايل') }}</h2></div>
        <div class="panel-body stack">
          <UiSwitch v-model="s.phone_punch" :label="$t('الموظفين يقدروا يسجّلوا من موبايلاتهم')" :hint="$t('من لينك شخصي بيتبعت لكل واحد، برقمه السري وصورته، وهو في المحل بس')" />
          <template v-if="s.phone_punch">
            <UiField :label="$t('إزاي نعرف إنه في المحل')" v-slot="x"><UiSelect :id="x.id" v-model="s.phone_check" :options="checks" /></UiField>
            <UiField v-if="s.phone_check !== 'network'" :label="$t('المسافة المسموحة من المحل (متر)')" v-slot="x"><UiInput :id="x.id" v-model.number="s.radius_m" type="number" min="30" max="2000" inputmode="numeric" style="max-width:200px" /></UiField>
            <UiAlert tone="info">{{ $t('الموبايل مايقدرش يسجّل لوحده أول ما يوصل: الموظف بيفتح اللينك ويدوس «سجّل». التسجيل الأوتوماتيك أول ما يدخل المحل محتاج تطبيق أندرويد، وده ممكن نعمله بعدين.') }}</UiAlert>
          </template>
          <div><UiButton variant="primary" icon="check" :loading="busy" @click="save">{{ $t('احفظ') }}</UiButton></div>
        </div>
      </section>

      <section v-if="s.phone_punch && s.phone_check !== 'network'" class="panel">
        <div class="panel-head"><h2>{{ $t('مكان الفرع') }}</h2></div>
        <div class="panel-body stack">
          <p class="sm t-2">{{ $t('افتح الصفحة دي من موبايلك وانت جوه الفرع، ودوس «ده مكان الفرع».') }}</p>
          <div v-for="b in d.branches" :key="b.id" class="p-row" style="align-items:center;gap:12px">
            <span class="grow stack" style="gap:0"><strong class="sm">{{ b.name }}</strong><span class="caption t-3 mono ltr" style="text-align:start">{{ b.lat != null ? `${b.lat.toFixed(5)}, ${b.lng.toFixed(5)}` : $t('مش متسجل') }}</span></span>
            <UiButton size="sm" variant="secondary" icon="pin" :loading="placing === b.id" @click="setPlace(b)">{{ $t('ده مكان الفرع') }}</UiButton>
          </div>
        </div>
      </section>

      <section v-if="s.phone_punch && s.phone_check !== 'place'" class="panel">
        <div class="panel-head"><h2>{{ $t('واي فاي المحل') }}</h2></div>
        <div class="panel-body stack">
          <p v-if="d.here.private && !d.here.internet" class="sm t-2">{{ $t('انت فاتح البرنامج من جوه شبكة المحل. أي موبايل على نفس الواي فاي بيتعرف لوحده، مش محتاج تضيف حاجة.') }}</p>
          <template v-else>
            <p class="sm t-2">{{ $t('افتح الصفحة دي من جهاز متوصل بواي فاي الفرع، ودوس «ده نت الفرع». أي موبايل يدخل من نفس النت هيتحسب في المحل.') }}</p>
            <div class="row wrap">
              <UiSelect v-if="d.branches.length > 1" v-model="netBranch" :options="d.branches.map((b: any) => ({ value: b.id, label: b.name }))" style="max-width:220px" :aria-label="$t('الفرع')" />
              <UiButton size="sm" variant="secondary" icon="wifi" :loading="busy" @click="addNet">{{ $t('ده نت الفرع') }}</UiButton>
              <span class="caption t-3 mono ltr">{{ d.here.ip }}</span>
            </div>
          </template>
          <div v-for="n in d.networks" :key="n.id" class="p-row" style="align-items:center;gap:12px">
            <span class="grow stack" style="gap:0"><span class="sm mono ltr" style="text-align:start">{{ n.ip }}</span><span class="caption t-3">{{ branchName(n.branch_id) }} · {{ n.added_by }} · {{ fmtDate(n.created_at) }}</span></span>
            <UiButton size="sm" variant="ghost" icon="trash" :aria-label="$t('شيله')" @click="dropNet(n)" />
          </div>
          <p class="caption t-3">{{ $t('لو النت بتاع المحل بيغيّر عنوانه (أغلب الراوترات المنزلية)، استخدم «مكان المحل» أو «الاتنين».') }}</p>
        </div>
      </section>

      <section v-if="pay" id="pay" class="panel">
        <div class="panel-head"><h2>{{ $t('قواعد حساب المرتب') }}</h2></div>
        <div class="panel-body stack">
          <div class="form-grid">
            <UiField :label="$t('اليوم = المرتب ÷')" :hint="$t('عدد أيام الشهر في الحساب (غالبًا 30)')" v-slot="x"><UiInput :id="x.id" v-model.number="pay.month_days" type="number" min="20" max="31" inputmode="numeric" /></UiField>
            <UiField :label="$t('اليوم الغياب بيتخصم كام يوم')" :hint="$t('1 = يوم بيوم، 2 = اليوم بيومين')" v-slot="x"><UiInput :id="x.id" v-model.number="pay.absence_rate" type="number" min="0" max="5" step="0.25" inputmode="decimal" /></UiField>
            <UiField :label="$t('دقيقة التأخير بتتخصم كام دقيقة')" :hint="$t('0 = التأخير مش بيتخصم')" v-slot="x"><UiInput :id="x.id" v-model.number="pay.late_rate" type="number" min="0" max="5" step="0.25" inputmode="decimal" /></UiField>
          </div>
          <UiSwitch v-model="pay.overtime_pay" :label="$t('الإضافي بيتحسب')" :hint="$t('الشغل بعد ساعات الوردية')" />
          <UiField v-if="pay.overtime_pay" :label="$t('ساعة الإضافي بكام ساعة')" v-slot="x"><UiInput :id="x.id" v-model.number="pay.overtime_rate" type="number" min="0" max="5" step="0.25" inputmode="decimal" style="max-width:200px" /></UiField>
          <div><UiButton variant="primary" icon="check" :loading="busy" @click="savePay">{{ $t('احفظ القواعد') }}</UiButton></div>
        </div>
      </section>

      <section class="panel">
        <div class="panel-head"><h2>{{ $t('الإجازات الرسمية') }}</h2></div>
        <div class="panel-body stack">
          <div class="row wrap">
            <UiInput v-model="hol.day" type="date" style="max-width:180px" :aria-label="$t('اليوم')" />
            <UiInput v-model="hol.name" :placeholder="$t('عيد الفطر، شم النسيم …')" style="max-width:260px" :aria-label="$t('اسم الإجازة')" />
            <UiButton size="sm" variant="secondary" icon="plus" :disabled="!hol.day || hol.name.trim().length < 2" @click="addHol">{{ $t('ضيف') }}</UiButton>
          </div>
          <div v-for="h in d.holidays" :key="h.day" class="p-row" style="align-items:center">
            <span class="grow"><strong class="sm">{{ h.name }}</strong> <span class="caption t-3">{{ fmtDate(h.day) }}</span></span>
            <UiButton size="sm" variant="ghost" icon="trash" :aria-label="$t('شيلها')" @click="dropHol(h)" />
          </div>
          <p class="caption t-3">{{ $t('الإجازة الرسمية مش بتتحسب غياب، ومش بتتخصم من رصيد الإجازات.') }}</p>
        </div>
      </section>
    </template>
  </div>
</template>
<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiAlert, UiButton, UiField, UiInput, UiSelect, UiSkeleton, UiSwitch, fmtDate, toast } from '../../ui';
import { api, errText } from '../../api';
import { can } from '../session';
import { t } from '../../i18n';
import '../hr.css';
import '../used.css';

/** The shop's attendance rules: grace, photos, phones (by place, by network or either), each branch's place and network, holidays. */
const d = ref<any>(null); const s = reactive<any>({}); const busy = ref(false); const placing = ref(''); const netBranch = ref('');
const hol = reactive({ day: '', name: '' });
const pay = ref<any>(null);
async function savePay() {
  busy.value = true;
  try { await api.put('/api/v1/hr/pay-settings', { month_days: Number(pay.value.month_days), late_rate: Number(pay.value.late_rate), absence_rate: Number(pay.value.absence_rate), overtime_pay: !!pay.value.overtime_pay, overtime_rate: Number(pay.value.overtime_rate) }); toast.success(t('اتحفظ')); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
const checks = [
  { value: 'either', label: t('مكانه قريب من المحل، أو متصل بواي فاي المحل') },
  { value: 'place', label: t('مكانه قريب من المحل (الـ Location)') },
  { value: 'network', label: t('متصل بواي فاي المحل بس') },
];
async function load() { try { d.value = await api.get('/api/v1/hr/settings'); Object.assign(s, d.value.settings); netBranch.value = netBranch.value || d.value.branches[0]?.id || ''; } catch (e) { toast.error(errText(e)); } }
const branchName = (id: string) => d.value?.branches.find((b: any) => b.id === id)?.name || '';
async function save() {
  busy.value = true;
  try { await api.put('/api/v1/hr/settings', { grace_minutes: Number(s.grace_minutes) || 0, photo_on_punch: s.photo_on_punch, phone_punch: s.phone_punch, phone_check: s.phone_check, radius_m: Number(s.radius_m) || 150 }); toast.success(t('اتحفظ')); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
function setPlace(b: any) {
  if (!navigator.geolocation) { toast.error(t('الجهاز ده مش بيعرف مكانه. افتحها من الموبايل.')); return; }
  placing.value = b.id;
  navigator.geolocation.getCurrentPosition(async (p) => {
    try {
      if (p.coords.accuracy > 150) toast.info(t('المكان مش دقيق قوي ({0} متر). جرّب جنب الشباك أو برا الباب.', [Math.round(p.coords.accuracy)]));
      await api.put(`/api/v1/hr/branches/${b.id}/place`, { lat: p.coords.latitude, lng: p.coords.longitude }); toast.success(t('مكان {0} اتسجل', [b.name])); await load();
    } catch (e) { toast.error(errText(e)); } finally { placing.value = ''; }
  }, () => { placing.value = ''; toast.error(t('اسمح للصفحة تعرف مكانك وجرّب تاني.')); }, { enableHighAccuracy: true, timeout: 20000 });
}
async function addNet() { busy.value = true; try { await api.post('/api/v1/hr/networks', { branch_id: netBranch.value }); toast.success(t('نت الفرع اتسجل')); await load(); } catch (e) { toast.error(errText(e)); } finally { busy.value = false; } }
async function dropNet(n: any) { try { await api.del(`/api/v1/hr/networks/${n.id}`); await load(); } catch (e) { toast.error(errText(e)); } }
async function addHol() { try { await api.post('/api/v1/hr/holidays', { day: hol.day, name: hol.name.trim() }); hol.day = ''; hol.name = ''; await load(); } catch (e) { toast.error(errText(e)); } }
async function dropHol(h: any) { try { await api.del(`/api/v1/hr/holidays/${h.day}`); await load(); } catch (e) { toast.error(errText(e)); } }
onMounted(async () => { await load(); if (can('hr.pay')) try { pay.value = await api.get('/api/v1/hr/pay-settings'); } catch { /* not shown */ } });
</script>
