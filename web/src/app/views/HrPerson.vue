<template>
  <div class="stack lg">
    <UiSkeleton v-if="!d" :lines="10" />
    <template v-else>
      <PageHeader :title="e.name" :description="[e.code, e.job, e.branch_name].filter(Boolean).join(' · ')">
        <template #status><UiBadge :tone="e.status === 'active' ? 'success' : 'neutral'" dot>{{ e.status === 'active' ? $t('شغال') : $t('ساب الشغل {0}', [e.left_on || '']) }}</UiBadge></template>
        <template #actions>
          <template v-if="can('hr.manage') && e.status === 'active'">
            <UiButton variant="ghost" icon="key" @click="pinOpen = true">{{ e.has_pin ? $t('غيّر الرقم السري') : $t('اعمله رقم سري') }}</UiButton>
            <UiButton variant="ghost" icon="phone" @click="linkOpen = true">{{ $t('لينك الموبايل') }}</UiButton>
            <UiButton variant="secondary" icon="edit" @click="openEdit">{{ $t('تعديل') }}</UiButton>
          </template>
          <UiButton v-if="can('hr.manage') && e.status === 'left'" variant="secondary" icon="refresh" @click="back">{{ $t('رجع الشغل') }}</UiButton>
        </template>
      </PageHeader>

      <UiAlert v-if="e.status === 'active' && !e.has_pin" tone="warning">
        <span class="row between wrap" style="width:100%">{{ $t('{0} مالوش رقم سري لسه، فمش هيقدر يسجّل حضوره.', [e.name]) }}<UiButton v-if="can('hr.manage')" size="sm" variant="primary" icon="key" @click="pinOpen = true">{{ $t('اعمله رقم سري') }}</UiButton></span>
      </UiAlert>

      <UiTabs v-model="tab" :tabs="tabs" />

      <!-- the month -->
      <template v-if="tab === 'month'">
        <div class="row between wrap">
          <span class="row" style="gap:6px">
            <UiButton size="sm" variant="ghost" icon="chevron" :aria-label="$t('الشهر اللي فات')" style="transform:scaleX(-1)" @click="shift(-1)" />
            <strong>{{ monthName }}</strong>
            <UiButton size="sm" variant="ghost" icon="chevron" :aria-label="$t('الشهر اللي بعده')" :disabled="month >= thisMonth" @click="shift(1)" />
          </span>
          <UiButton v-if="can('hr.attendance') && e.status === 'active'" size="sm" variant="secondary" icon="edit" @click="openTyped(null)">{{ $t('سجّل بصمة ناقصة') }}</UiButton>
        </div>
        <UiSkeleton v-if="!m" :lines="6" />
        <template v-else>
          <div class="hr-totals">
            <div class="hr-total"><span>{{ $t('أيام الشغل') }}</span><strong class="num">{{ m.totals.work_days }}</strong></div>
            <div class="hr-total"><span>{{ $t('حضر') }}</span><strong class="num">{{ m.totals.present }}</strong></div>
            <div class="hr-total"><span>{{ $t('غاب') }}</span><strong class="num" :class="{ 'ug-out': m.totals.absent }">{{ m.totals.absent }}</strong></div>
            <div class="hr-total"><span>{{ $t('تأخير') }}</span><strong>{{ m.totals.late_days ? $t('{0} مرة · {1}', [m.totals.late_days, fmtMinutes(m.totals.late_min)]) : '—' }}</strong></div>
            <div class="hr-total"><span>{{ $t('ساعات الشغل') }}</span><strong>{{ fmtMinutes(m.totals.worked_min) }}</strong></div>
            <div class="hr-total"><span>{{ $t('إضافي') }}</span><strong>{{ m.totals.overtime_min ? fmtMinutes(m.totals.overtime_min) : '—' }}</strong></div>
            <div class="hr-total"><span>{{ $t('إجازات') }}</span><strong class="num">{{ m.totals.leave_days }}</strong></div>
          </div>
          <section class="panel">
            <div class="panel-body flush" style="overflow-x:auto">
              <table class="hr-month">
                <thead><tr><th>{{ $t('اليوم') }}</th><th>{{ $t('الحالة') }}</th><th>{{ $t('حضور') }}</th><th>{{ $t('انصراف') }}</th><th>{{ $t('اشتغل') }}</th><th>{{ $t('تأخير') }}</th><th>{{ $t('البصمات') }}</th></tr></thead>
                <tbody>
                  <tr v-for="x in [...m.days].reverse()" :key="x.day" :class="{ muted: x.off || x.holiday || x.leave }">
                    <td><strong class="sm">{{ dayName(x.day) }}</strong></td>
                    <td><UiBadge :tone="HR_TONE[x.status] || 'neutral'">{{ x.holiday ? x.holiday : x.leave ? $t('إجازة {0}', [LEAVE_KIND[x.leave.kind]]) : HR_STATUS[x.status] }}</UiBadge></td>
                    <td class="num">{{ time12(x.first_in_hm) }}</td>
                    <td class="num">{{ x.missing_out ? '—' : time12(x.last_out_hm) }}</td>
                    <td>{{ x.worked_min ? fmtMinutes(x.worked_min) : '—' }}</td>
                    <td><span v-if="x.late_min" class="hr-late">{{ fmtMinutes(x.late_min) }}</span><span v-else class="t-3">—</span></td>
                    <td>
                      <span class="hr-punches">
                        <button v-for="p in x.punches" :key="p.id" type="button" class="hr-chip" :class="[p.kind, { flag: p.flag }]" :title="[SOURCE[p.source], p.flag ? FLAG[p.flag] : '', p.note || ''].filter(Boolean).join(' · ')" @click="view = p">
                          <UiIcon :name="SOURCE_ICON[p.source] || 'clock'" :size="12" />{{ p.kind === 'in' ? $t('حضور') : $t('انصراف') }} {{ fmtTime(p.at) }}<UiIcon v-if="p.photo" name="camera" :size="12" />
                        </button>
                      </span>
                    </td>
                  </tr>
                </tbody>
              </table>
              <UiEmpty v-if="!m.days.length" icon="calendar" :title="$t('مفيش أيام في الشهر ده')" />
            </div>
          </section>
        </template>
      </template>

      <!-- the details -->
      <div v-if="tab === 'data'" class="ug-grid">
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('بيانات الموظف') }}</h2></div>
          <div class="panel-body">
            <dl class="kv">
              <dt>{{ $t('الكود') }}</dt><dd class="mono ltr">{{ e.code }}</dd>
              <dt>{{ $t('الموبايل') }}</dt><dd class="mono ltr">{{ e.phone || '—' }}</dd>
              <dt>{{ $t('الوظيفة') }}</dt><dd>{{ e.job || '—' }}</dd>
              <dt>{{ $t('الفرع') }}</dt><dd>{{ e.branch_name }}</dd>
              <dt>{{ $t('المواعيد') }}</dt><dd>{{ shiftText(e) }}</dd>
              <dt>{{ $t('أيام الراحة') }}</dt><dd>{{ daysOffText(e.days_off) }}</dd>
              <dt>{{ $t('السماح') }}</dt><dd>{{ e.grace_minutes != null ? fmtMinutes(e.grace_minutes) : $t('إعداد المحل') }}</dd>
              <template v-if="e.salary != null"><dt>{{ $t('المرتب') }}</dt><dd class="num">{{ fmtMoney(e.salary, cur) }}{{ e.pay_type === 'daily' ? ' / ' + $t('يوم') : '' }}</dd></template>
              <dt>{{ $t('بدأ الشغل') }}</dt><dd>{{ e.hired_on ? fmtDate(e.hired_on) : '—' }}</dd>
              <dt>{{ $t('رقم البطاقة') }}</dt><dd class="mono ltr">{{ e.national_id || '—' }}</dd>
              <dt>{{ $t('جهاز البصمة') }}</dt><dd class="mono ltr">{{ e.zk_user || '—' }}</dd>
              <template v-if="e.note"><dt>{{ $t('ملاحظة') }}</dt><dd>{{ e.note }}</dd></template>
            </dl>
          </div>
        </section>
        <aside class="stack lg">
          <section class="panel">
            <div class="panel-head"><h2>{{ $t('صورة الموظف') }}</h2></div>
            <div class="panel-body stack" style="align-items:center">
              <span class="hr-av lg"><img v-if="e.photo" :src="e.photo.md" alt="" /><template v-else>{{ initials(e.name) }}</template></span>
              <p class="caption t-3" style="text-align:center">{{ $t('بتظهر جنب صور البصمات عشان تقارن بسهولة.') }}</p>
              <span v-if="can('hr.manage')" class="row wrap" style="justify-content:center">
                <UiButton size="sm" variant="outline" icon="camera" :loading="photoBusy" @click="camOpen = true">{{ $t('صوّر') }}</UiButton>
                <label class="ui-btn sm outline ps-file"><UiIcon name="image" :size="14" /><span>{{ $t('اختار صورة') }}</span><input type="file" accept="image/*" @change="pickPhoto" /></label>
              </span>
            </div>
          </section>
          <section class="panel">
            <div class="panel-head"><h2>{{ $t('إزاي بيسجّل') }}</h2></div>
            <div class="panel-body stack">
              <div class="row between"><span>{{ $t('الرقم السري') }}</span><UiBadge :tone="e.has_pin ? 'success' : 'warning'" dot>{{ e.has_pin ? $t('متسجل') : $t('مش متسجل') }}</UiBadge></div>
              <div class="row between"><span>{{ $t('لينك الموبايل') }}</span><UiBadge :tone="e.has_link ? 'info' : 'neutral'">{{ e.has_link ? $t('اتبعت {0}', [fmtDate(e.link_at)]) : $t('لسه') }}</UiBadge></div>
              <div class="row between"><span>{{ $t('من الموبايل') }}</span><span class="sm">{{ e.phone_punch ? $t('مسموح') : $t('مش مسموح') }}</span></div>
              <UiButton v-if="can('hr.manage') && e.status === 'active'" variant="ghost" icon="door" @click="leave">{{ $t('ساب الشغل') }}</UiButton>
            </div>
          </section>
        </aside>
      </div>

      <!-- leave -->
      <template v-if="tab === 'leaves'">
        <div class="hr-totals">
          <div class="hr-total"><span>{{ $t('رصيد السنة') }}</span><strong class="num">{{ d.balance.allowed }}</strong></div>
          <div class="hr-total"><span>{{ $t('خد') }}</span><strong class="num">{{ d.balance.used }}</strong></div>
          <div class="hr-total"><span>{{ $t('فاضل') }}</span><strong class="num">{{ d.balance.left }}</strong></div>
          <div v-if="d.balance.pending" class="hr-total"><span>{{ $t('مستني الرد') }}</span><strong class="num">{{ d.balance.pending }}</strong></div>
        </div>
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('الإجازات') }}</h2><UiButton v-if="can('hr.leaves') && e.status === 'active'" size="sm" variant="secondary" icon="plus" :to="`/hr/leaves?employee=${e.id}&new=1`">{{ $t('سجّل إجازة') }}</UiButton></div>
          <div class="panel-body flush">
            <div v-for="l in d.leaves" :key="l.id" class="p-row">
              <span class="grow stack" style="gap:0"><strong class="sm">{{ LEAVE_KIND[l.kind] }} · {{ $t('{0} يوم', [l.days]) }}</strong><span class="caption t-3">{{ fmtDate(l.from_day) }} – {{ fmtDate(l.to_day) }}{{ l.reason ? ` · ${l.reason}` : '' }}</span></span>
              <UiBadge :tone="LEAVE_TONE[l.status]">{{ LEAVE_STATUS[l.status] }}</UiBadge>
            </div>
            <UiEmpty v-if="!d.leaves.length" icon="calendar" :title="$t('مفيش إجازات')" />
          </div>
        </section>
      </template>

      <!-- advances -->
      <section v-if="tab === 'advances'" class="panel">
        <div class="panel-head"><h2>{{ $t('السلف') }}</h2><UiButton v-if="can('hr.advances') && e.status === 'active'" size="sm" variant="secondary" icon="plus" :to="`/hr/advances?employee=${e.id}&new=1`">{{ $t('سلفة جديدة') }}</UiButton></div>
        <div class="panel-body flush">
          <RouterLink v-for="a in d.advances" :key="a.id" :to="`/hr/advances?open=${a.id}`" class="p-row" style="text-decoration:none;color:inherit">
            <span class="grow stack" style="gap:0"><strong class="sm"><span class="mono ltr">{{ a.code }}</span> · {{ fmtMoney(a.amount, cur) }}</strong>
              <span class="caption t-3">{{ $t('{0} قسط × {1} من {2}', [a.installments, fmtMoney(a.per_month, cur), a.start_month]) }} · {{ fmtDate(a.created_at) }}</span></span>
            <span class="stack" style="gap:2px;align-items:flex-end"><UiBadge :tone="ADV_TONE[a.status]">{{ ADV_STATUS[a.status] }}</UiBadge><span v-if="a.status === 'open'" class="caption num">{{ $t('باقي {0}', [fmtMoney(a.remaining, cur)]) }}</span></span>
          </RouterLink>
          <UiEmpty v-if="!d.advances?.length" icon="wallet" :title="$t('مفيش سلف')" />
        </div>
      </section>
    </template>

    <!-- PIN -->
    <UiModal :open="pinOpen" :title="$t('الرقم السري لـ {0}', [e.name || ''])" size="sm" @close="closePin">
      <div v-if="newPin" class="stack">
        <p>{{ $t('اديله الرقم ده. مش هيظهر تاني، ولو نسيه اعمله رقم جديد.') }}</p>
        <div class="hr-pin" aria-live="polite">{{ newPin }}</div>
      </div>
      <div v-else class="stack">
        <p class="sm t-2">{{ $t('الموظف بيكتب الرقم ده على شاشة الحضور أو على موبايله. لكل موظف رقم مختلف.') }}</p>
        <UiField :label="$t('اكتب رقم (4 لـ 6 أرقام)')" :hint="$t('أو سيبه فاضي والبرنامج يختار رقم')" v-slot="x"><UiInput :id="x.id" v-model="pinText" mono inputmode="numeric" maxlength="6" autocomplete="off" /></UiField>
      </div>
      <template #footer>
        <template v-if="!newPin">
          <UiButton variant="primary" icon="key" :loading="busy" @click="savePin">{{ pinText ? $t('احفظ الرقم') : $t('اختارلي رقم') }}</UiButton>
          <UiButton v-if="e.has_pin" variant="ghost" @click="clearPin">{{ $t('امسح الرقم') }}</UiButton>
        </template>
        <UiButton variant="ghost" @click="closePin">{{ newPin ? $t('تمام') : $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>

    <!-- phone link -->
    <UiModal :open="linkOpen" :title="$t('لينك الموبايل')" size="sm" @close="linkOpen = false; link = ''">
      <div class="stack">
        <p class="sm t-2">{{ $t('صفحة الموظف على موبايله: يسجّل حضوره وهو في المحل برقمه السري، ويشوف أيامه ويطلب إجازة. لينك جديد بيقفل القديم.') }}</p>
        <UiAlert v-if="!settings?.phone_punch" tone="info">{{ $t('الحضور من الموبايل مقفول في الإعدادات. اللينك هيفتح أيامه وطلب الإجازة بس لحد ما تفتحه.') }}</UiAlert>
        <template v-if="link">
          <UiInput :model-value="link" readonly mono :aria-label="$t('اللينك')" />
          <p v-if="sent" class="caption" :class="sent.ok === false ? 'ug-warn' : 't-3'">{{ sent.ok === false ? $t('مااتبعتش على واتساب ({0}). انسخه وابعته بنفسك.', [SKIP[sent.skip] || sent.skip || '']) : $t('اتبعت على واتساب الموظف') }}</p>
        </template>
      </div>
      <template #footer>
        <UiButton variant="primary" icon="whatsapp" :loading="busy" :disabled="!e.phone" @click="makeLink(true)">{{ $t('ابعته على واتساب') }}</UiButton>
        <UiButton variant="secondary" icon="copy" :loading="busy" @click="link ? copy() : makeLink(false)">{{ link ? $t('انسخ') : $t('اعمل لينك وانسخه') }}</UiButton>
      </template>
    </UiModal>

    <!-- edit -->
    <UiModal :open="editOpen" :title="$t('تعديل {0}', [e.name || ''])" size="lg" @close="editOpen = false">
      <HrEmployeeForm v-if="ed" :f="ed" :branch-options="branchOptions" :pay="can('hr.pay')" :shop-grace="settings?.grace_minutes ?? 10" />
      <template #footer>
        <UiButton variant="primary" icon="check" :loading="busy" @click="saveEdit">{{ $t('احفظ') }}</UiButton>
        <UiButton variant="ghost" @click="editOpen = false">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>

    <!-- a typed punch -->
    <UiModal :open="typedOpen" :title="$t('بصمة ناقصة')" size="sm" @close="typedOpen = false">
      <div class="stack">
        <p class="sm t-2">{{ $t('لو نسي يبصم أو الشاشة كانت مقفولة. البصمة هتتعلّم إنها اتكتبت بالإيد، باسمك والسبب.') }}</p>
        <div class="form-grid">
          <UiField :label="$t('اليوم والساعة')" required v-slot="x"><UiInput :id="x.id" v-model="typed.local" type="datetime-local" /></UiField>
          <UiField :label="$t('النوع')" v-slot="x"><UiSelect :id="x.id" v-model="typed.kind" :options="[{ value: 'in', label: $t('حضور') }, { value: 'out', label: $t('انصراف') }]" /></UiField>
        </div>
        <UiField :label="$t('السبب')" required v-slot="x"><UiInput :id="x.id" v-model="typed.note" :placeholder="$t('نسي يبصم انصراف …')" /></UiField>
      </div>
      <template #footer>
        <UiButton variant="primary" icon="check" :loading="busy" :disabled="!typed.local || typed.note.trim().length < 3" @click="saveTyped">{{ $t('سجّل') }}</UiButton>
        <UiButton variant="ghost" @click="typedOpen = false">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>

    <!-- a punch -->
    <UiModal :open="!!view" :title="view ? (view.kind === 'in' ? $t('حضور') : $t('انصراف')) + ' ' + fmtTime(view.at) : ''" size="md" @close="view = null">
      <div v-if="view" class="stack">
        <img v-if="view.photo" class="hr-big" :src="view.photo.md" :alt="$t('صورة البصمة')" />
        <p v-else class="caption t-3">{{ $t('البصمة دي من غير صورة') }}</p>
        <dl class="kv">
          <dt>{{ $t('من') }}</dt><dd>{{ SOURCE[view.source] }}</dd>
          <template v-if="view.flag"><dt>{{ $t('ملاحظة') }}</dt><dd>{{ FLAG[view.flag] || view.flag }}</dd></template>
          <template v-if="view.note"><dt>{{ $t('السبب') }}</dt><dd>{{ view.note }}</dd></template>
          <template v-if="view.network"><dt>{{ $t('الشبكة') }}</dt><dd>{{ NETWORK[view.network] }}</dd></template>
          <template v-if="view.distance_m != null"><dt>{{ $t('بعده عن المحل') }}</dt><dd>{{ $t('{0} متر', [view.distance_m]) }}</dd></template>
          <template v-if="view.by_label"><dt>{{ $t('سجّلها') }}</dt><dd>{{ view.by_label }}</dd></template>
        </dl>
      </div>
      <template v-if="view && can('hr.attendance')" #footer>
        <UiButton variant="danger" icon="ban" @click="voidIt(view)">{{ $t('الغي البصمة دي') }}</UiButton>
      </template>
    </UiModal>
    <CameraShot :open="camOpen" facing="user" :title="$t('صورة الموظف')" @close="camOpen = false" @shot="(b: Blob) => uploadPhoto(b, 'face.jpg')" />
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiAlert, UiBadge, UiButton, UiEmpty, UiField, UiIcon, UiInput, UiModal, UiSelect, UiSkeleton, UiTabs, confirm, fmtDate, fmtMoney, fmtTime, prompt, storeDay, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { prepareImage } from '../../lib/image';
import { can, me } from '../session';
import { t } from '../../i18n';
import { ADV_STATUS, ADV_TONE, FLAG, HR_STATUS, HR_TONE, LEAVE_KIND, LEAVE_STATUS, LEAVE_TONE, NETWORK, SOURCE, SOURCE_ICON, WEEKDAYS, daysOffText, fmtMinutes, initials, shiftText, time12, useHrBranches } from '../hr';
import HrEmployeeForm from '../components/HrEmployeeForm.vue';
import CameraShot from '../components/CameraShot.vue';
import '../hr.css';
import '../used.css';

/** One employee's file: their month day by day with every punch and its photo, their details, leave and advances. */
const route = useRoute();
const { branchOptions } = useHrBranches();
const d = ref<any>(null); const m = ref<any>(null); const settings = ref<any>(null);
const e = computed(() => d.value?.employee || {});
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
const thisMonth = computed(() => storeDay(tz.value).slice(0, 7));
const month = ref(''); const tab = ref('month');
const tabs = computed(() => [
  { key: 'month', label: t('الحضور') }, { key: 'data', label: t('البيانات') }, { key: 'leaves', label: t('الإجازات') },
  ...(d.value?.advances ? [{ key: 'advances', label: t('السلف'), count: d.value.advances.filter((a: any) => a.status === 'open').length || undefined }] : []),
]);
const monthName = computed(() => month.value ? new Date(`${month.value}-15T00:00:00Z`).toLocaleDateString('ar-EG-u-nu-latn', { month: 'long', year: 'numeric', timeZone: 'UTC' }) : '');
const dayName = (x: string) => `${WEEKDAYS[new Date(`${x}T00:00:00Z`).getUTCDay()]} ${Number(x.slice(8, 10))}`;
const busy = ref(false); const view = ref<any>(null);

async function load() { try { d.value = await api.get(`/api/v1/hr/employees/${route.params.id}`); } catch (err) { toast.error(errText(err)); } }
async function loadMonth() { m.value = null; try { m.value = await api.get(`/api/v1/hr/employees/${route.params.id}/month` + qs({ month: month.value })); } catch (err) { toast.error(errText(err)); } }
function shift(n: number) { const [y, mo] = month.value.split('-').map(Number); const x = new Date(Date.UTC(y, mo - 1 + n, 1)); month.value = x.toISOString().slice(0, 7); }
watch(month, loadMonth);

/* PIN */
const pinOpen = ref(false); const pinText = ref(''); const newPin = ref('');
async function savePin() {
  busy.value = true;
  try { newPin.value = (await api.post(`/api/v1/hr/employees/${e.value.id}/pin`, { pin: pinText.value || null })).pin; await load(); }
  catch (err) { toast.error(errText(err)); } finally { busy.value = false; }
}
async function clearPin() { try { await api.del(`/api/v1/hr/employees/${e.value.id}/pin`); toast.success(t('الرقم اتمسح')); pinOpen.value = false; await load(); } catch (err) { toast.error(errText(err)); } }
function closePin() { pinOpen.value = false; pinText.value = ''; newPin.value = ''; }

/* phone link */
const SKIP: Record<string, string> = { not_connected: t('واتساب المحل مش متوصل'), module_off: t('واتساب مقفول'), no_phone: t('مالوش موبايل'), template_off: t('الرسالة مقفولة') };
const linkOpen = ref(false); const link = ref(''); const sent = ref<any>(null);
async function makeLink(send: boolean) {
  busy.value = true;
  try { const r = await api.post(`/api/v1/hr/employees/${e.value.id}/link`, { send }); link.value = r.link; sent.value = r.sent; if (!send) await copy(); else if (r.sent?.ok !== false) toast.success(t('اتبعت على واتساب')); await load(); }
  catch (err) { toast.error(errText(err)); } finally { busy.value = false; }
}
async function copy() { try { await navigator.clipboard.writeText(link.value); toast.success(t('اتنسخ')); } catch { toast.info(t('انسخه من الخانة')); } }

/* edit */
const editOpen = ref(false); const ed = ref<any>(null);
function openEdit() { ed.value = reactive({ ...e.value, days_off: [...(e.value.days_off || [])], phone: e.value.phone || '', job: e.value.job || '', national_id: e.value.national_id || '', hired_on: e.value.hired_on || '', zk_user: e.value.zk_user || '', note: e.value.note || '' }); editOpen.value = true; }
async function saveEdit() {
  const f = ed.value; busy.value = true;
  try {
    const body: any = { name: f.name.trim(), phone: f.phone || null, job: f.job || null, branch_id: f.branch_id, national_id: f.national_id || null, hired_on: f.hired_on || null, shift_start: f.shift_start, shift_end: f.shift_end,
      grace_minutes: f.grace_minutes === '' || f.grace_minutes == null ? null : Number(f.grace_minutes), annual_leave: Number(f.annual_leave) || 0, days_off: [...f.days_off].sort(), phone_punch: f.phone_punch, zk_user: f.zk_user || null, note: f.note || null };
    if (can('hr.pay')) { body.pay_type = f.pay_type; if (f.salary !== '' && f.salary != null) body.salary = Number(f.salary); }
    await api.put(`/api/v1/hr/employees/${e.value.id}`, body); editOpen.value = false; toast.success(t('اتحفظ')); await load(); await loadMonth();
  } catch (err) { toast.error(errText(err)); } finally { busy.value = false; }
}
async function leave() {
  const ok = await confirm({ title: t('{0} ساب الشغل؟', [e.value.name]), message: t('رقمه السري ولينك الموبايل هيتقفلوا، وحضوره القديم هيفضل محفوظ.'), confirmLabel: t('أيوه ساب'), danger: true });
  if (!ok) return;
  try { await api.post(`/api/v1/hr/employees/${e.value.id}/left`, {}); await load(); } catch (err) { toast.error(errText(err)); }
}
async function back() { try { await api.post(`/api/v1/hr/employees/${e.value.id}/back`, {}); toast.success(t('رجع الشغل. اعمله رقم سري جديد.')); await load(); } catch (err) { toast.error(errText(err)); } }

/* face photo */
const camOpen = ref(false); const photoBusy = ref(false);
async function uploadPhoto(blob: Blob, name: string) {
  photoBusy.value = true;
  try { const small = await prepareImage(new File([blob], name, { type: blob.type || 'image/jpeg' }), 1200); await api.upload(`/api/v1/hr/employees/${e.value.id}/photo`, small, name); toast.success(t('الصورة اتحفظت')); await load(); }
  catch (err) { toast.error(errText(err)); } finally { photoBusy.value = false; }
}
function pickPhoto(ev: Event) { const i = ev.target as HTMLInputElement; const f = i.files?.[0]; i.value = ''; if (f) void uploadPhoto(f, f.name); }

/* typed and voided punches */
const typedOpen = ref(false); const typed = reactive({ local: '', kind: 'out', note: '' });
function openTyped(day: string | null) { typed.local = `${day || storeDay(tz.value)}T${String(e.value.shift_end || '17:00').slice(0, 5)}`; typed.kind = 'out'; typed.note = ''; typedOpen.value = true; }
async function saveTyped() {
  busy.value = true;
  try { await api.post('/api/v1/hr/punches', { employee_id: e.value.id, local: typed.local.slice(0, 16), kind: typed.kind, note: typed.note.trim() }); typedOpen.value = false; toast.success(t('البصمة اتسجلت')); await loadMonth(); }
  catch (err) { toast.error(errText(err)); } finally { busy.value = false; }
}
async function voidIt(p: any) {
  const reason = await prompt({ title: t('الغي البصمة؟'), message: t('البصمة هتفضل في السجل متعلّمة إنها اتلغت.'), label: t('السبب'), confirmLabel: t('الغيها'), danger: true });
  if (!reason || reason.trim().length < 3) return;
  try { await api.post(`/api/v1/hr/punches/${p.id}/void`, { reason: reason.trim() }); view.value = null; toast.success(t('البصمة اتلغت')); await loadMonth(); } catch (err) { toast.error(errText(err)); }
}

onMounted(async () => {
  month.value = thisMonth.value;
  await load();
  api.get('/api/v1/hr/settings').then((r: any) => { settings.value = r.settings; }).catch(() => undefined);
  if (route.query.pin && can('hr.manage') && !e.value.has_pin) pinOpen.value = true;
});
</script>
