<template>
  <main class="sa" dir="rtl">
    <div v-if="state === 'loading'" class="sa-center"><UiIcon name="spinner" class="spin" :size="28" /></div>
    <div v-else-if="state === 'nolink'" class="sa-center stack" style="text-align:center">
      <UiIcon name="link" :size="36" />
      <h1>{{ $t('اللينك ده مش شغال') }}</h1>
      <p class="t-2">{{ $t('اطلب من المدير يبعتلك لينك الحضور تاني على الواتساب.') }}</p>
    </div>
    <template v-else-if="me">
      <header class="sa-head">
        <span class="hr-av">{{ initials(me.name) }}</span>
        <span class="stack" style="gap:0"><strong>{{ me.name }}</strong><span class="caption t-3">{{ me.store }}{{ me.branch ? ` · ${me.branch}` : '' }}</span></span>
      </header>

      <!-- first time: choose a PIN -->
      <section v-if="!me.has_pin" class="sa-card stack">
        <h2>{{ $t('اختار رقمك السري') }}</h2>
        <p class="sm t-2">{{ $t('4 لـ 6 أرقام، محدش يعرفه غيرك. هتكتبه كل مرة تسجّل حضورك هنا أو على شاشة المحل.') }}</p>
        <UiInput v-model="newPin" type="password" inputmode="numeric" maxlength="6" autocomplete="new-password" :aria-label="$t('الرقم السري')" />
        <UiButton variant="primary" block :loading="busy" :disabled="!/^\d{4,6}$/.test(newPin)" @click="choosePin">{{ $t('احفظ رقمي') }}</UiButton>
      </section>

      <!-- today -->
      <section v-else class="sa-card sa-today">
        <span class="caption t-3">{{ $t('ميعادك {0}', [`${time12(me.shift_start)} – ${time12(me.shift_end)}`]) }}</span>
        <h2>{{ todayLine }}</h2>
        <span v-if="me.today?.late_min" class="hr-late">{{ $t('متأخر {0}', [fmtMinutes(me.today.late_min)]) }}</span>
        <UiButton v-if="me.phone_punch" variant="primary" block class="sa-big" :icon="isIn ? 'door' : 'check'" @click="openPunch">{{ isIn ? $t('سجّل انصراف') : $t('سجّل حضور') }}</UiButton>
        <p v-else class="sm t-2">{{ $t('الحضور من الموبايل مقفول. سجّل من شاشة المحل.') }}</p>
        <p v-if="me.phone_punch" class="caption t-3">{{ checkHint }}</p>
      </section>

      <!-- this month -->
      <section v-if="me.has_pin" class="sa-card">
        <div class="row between"><h2>{{ $t('الشهر ده') }}</h2><span class="caption t-3">{{ $t('حضرت {0} · غبت {1}', [me.month.totals.present, me.month.totals.absent]) }}</span></div>
        <p v-if="me.month.totals.late_days" class="caption hr-late">{{ $t('اتأخرت {0} مرة ({1})', [me.month.totals.late_days, fmtMinutes(me.month.totals.late_min)]) }}</p>
        <div class="sa-days">
          <div v-for="x in [...me.month.days].reverse()" :key="x.day" class="sa-day">
            <span class="sm">{{ dayName(x.day) }}</span>
            <UiBadge :tone="HR_TONE[x.status] || 'neutral'">{{ x.holiday || (x.leave ? $t('إجازة') : HR_STATUS[x.status]) }}</UiBadge>
            <span class="caption t-3 num">{{ x.first_in ? time12(x.first_in) : '' }}{{ x.last_out ? ` – ${time12(x.last_out)}` : '' }}</span>
          </div>
        </div>
      </section>

      <!-- leave -->
      <section v-if="me.has_pin" class="sa-card stack">
        <div class="row between"><h2>{{ $t('الإجازات') }}</h2><span class="caption t-3">{{ $t('فاضلك {0} يوم', [me.balance.left]) }}</span></div>
        <div v-for="l in me.leaves" :key="l.code" class="row between" style="gap:8px">
          <span class="sm">{{ LEAVE_KIND[l.kind] }} · {{ l.from_day }}{{ l.to_day !== l.from_day ? ` → ${l.to_day}` : '' }}</span>
          <UiBadge :tone="LEAVE_TONE[l.status]">{{ LEAVE_STATUS[l.status] }}</UiBadge>
        </div>
        <UiButton variant="secondary" icon="calendar" @click="leaveOpen = true">{{ $t('اطلب إجازة') }}</UiButton>
        <p v-if="me.advances.count" class="caption t-3">{{ $t('عليك سلف باقي منها {0}', [fmtNum(me.advances.remaining, 2)]) }}</p>
      </section>
    </template>

    <!-- punching -->
    <UiModal :open="punchOpen" :title="isIn ? $t('سجّل انصراف') : $t('سجّل حضور')" size="sm" @close="closePunch">
      <div v-if="done" class="stack" style="align-items:center;text-align:center">
        <span class="sa-ok"><UiIcon name="check" :size="30" /></span>
        <h2>{{ done.repeat ? $t('اتسجلت من شوية') : done.kind === 'in' ? $t('حضورك اتسجل {0}', [fmtTime(done.at)]) : $t('انصرافك اتسجل {0}', [fmtTime(done.at)]) }}</h2>
        <p v-if="done.late_min" class="hr-late">{{ $t('متأخر {0}', [fmtMinutes(done.late_min)]) }}</p>
      </div>
      <div v-else class="stack">
        <div v-if="me?.photo_on_punch" class="sa-selfie">
          <img v-if="selfie" :src="selfie" :alt="$t('صورتك')" />
          <UiButton v-else variant="outline" icon="camera" block @click="camOpen = true">{{ $t('صوّر نفسك') }}</UiButton>
          <UiButton v-if="selfie" size="sm" variant="ghost" @click="camOpen = true">{{ $t('صوّر تاني') }}</UiButton>
        </div>
        <UiField :label="$t('رقمك السري')" v-slot="x"><UiInput :id="x.id" v-model="pin" type="password" inputmode="numeric" maxlength="6" autocomplete="off" /></UiField>
        <p class="caption t-3">{{ where }}</p>
        <UiAlert v-if="why" tone="warning">{{ why }}</UiAlert>
      </div>
      <template #footer>
        <UiButton v-if="!done" variant="primary" icon="check" :loading="busy" :disabled="pin.length < 4 || (me?.photo_on_punch && !selfieBlob)" @click="sendPunch">{{ $t('تأكيد') }}</UiButton>
        <UiButton variant="ghost" @click="closePunch">{{ done ? $t('تمام') : $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>

    <UiModal :open="leaveOpen" :title="$t('اطلب إجازة')" size="sm" @close="leaveOpen = false">
      <div class="stack">
        <UiField :label="$t('النوع')" v-slot="x"><UiSelect :id="x.id" v-model="lv.kind" :options="Object.entries(LEAVE_KIND).map(([value, label]) => ({ value, label }))" /></UiField>
        <div class="form-grid">
          <UiField :label="$t('من')" v-slot="x"><UiInput :id="x.id" v-model="lv.from" type="date" /></UiField>
          <UiField :label="$t('لحد')" v-slot="x"><UiInput :id="x.id" v-model="lv.to" type="date" /></UiField>
        </div>
        <UiField :label="$t('السبب')" v-slot="x"><UiInput :id="x.id" v-model="lv.reason" /></UiField>
      </div>
      <template #footer>
        <UiButton variant="primary" :loading="busy" :disabled="!lv.from || !lv.to" @click="askLeave">{{ $t('ابعت الطلب') }}</UiButton>
        <UiButton variant="ghost" @click="leaveOpen = false">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>
    <CameraShot :open="camOpen" facing="user" :title="$t('صوّر نفسك')" @close="camOpen = false" @shot="gotSelfie" />
  </main>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { UiAlert, UiBadge, UiButton, UiField, UiIcon, UiInput, UiModal, UiSelect, fmtNum, fmtTime, toast } from '../../ui';
import { t } from '../../i18n';
import { HR_STATUS, HR_TONE, LEAVE_KIND, LEAVE_STATUS, LEAVE_TONE, WEEKDAYS, fmtMinutes, initials, time12 } from '../hr';
import CameraShot from '../components/CameraShot.vue';
import '../hr.css';

/**
 * The employee's own page on their phone (/e/<link>): no login, the personal link is the key (kept on the phone, taken out of
 * the address bar), and the PIN confirms every punch. A punch is accepted only at the shop: the place the phone reports, or the
 * shop's network — the server decides, this page only asks the phone where it is.
 */
const route = useRoute(); const router = useRouter();
const KEY = 'ros.staff.link';
const state = ref<'loading' | 'nolink' | 'ok'>('loading'); const me = ref<any>(null); const busy = ref(false);
let token = '';
async function call(method: string, url: string, body?: any, raw?: Blob) {
  const headers: Record<string, string> = { 'X-Staff-Link': token };
  if (raw) headers['Content-Type'] = raw.type || 'image/jpeg'; else if (body !== undefined) headers['Content-Type'] = 'application/json';
  const r = await fetch(`/api/v1/staff-app${url}`, { method, headers, body: raw || (body !== undefined ? JSON.stringify(body) : undefined), credentials: 'omit' });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) { const e: any = new Error(data?.message_ar || data?.message || t('حصلت مشكلة، جرّب تاني')); e.status = r.status; throw e; }
  return data;
}
async function load() {
  try { me.value = await call('GET', '/me'); state.value = 'ok'; }
  catch (e: any) { state.value = e.status === 401 ? 'nolink' : 'ok'; if (e.status !== 401) toast.error(e.message); }
}
const isIn = computed(() => ['in', 'late_in'].includes(me.value?.today?.status));
const todayLine = computed(() => {
  const x = me.value?.today;
  if (!x || !x.punches?.length) return t('لسه مسجّلتش حضور النهارده');
  if (isIn.value) return t('موجود من {0}', [time12(x.first_in)]);
  return t('حضرت {0} ومشيت {1}', [time12(x.first_in), time12(x.last_out)]);
});
const checkHint = computed(() => me.value?.phone_check === 'network' ? t('لازم تكون متصل بواي فاي المحل.') : me.value?.phone_check === 'place' ? t('لازم تكون في المحل والـ Location مفتوح.') : t('لازم تكون في المحل: الـ Location مفتوح أو متصل بواي فاي المحل.'));
const dayName = (x: string) => `${WEEKDAYS[new Date(`${x}T00:00:00Z`).getUTCDay()]} ${Number(x.slice(8, 10))}`;

/* PIN */
const newPin = ref('');
async function choosePin() { busy.value = true; try { await call('POST', '/pin', { pin: newPin.value }); newPin.value = ''; toast.success(t('رقمك اتحفظ')); await load(); } catch (e: any) { toast.error(e.message); } finally { busy.value = false; } }

/* punching */
const punchOpen = ref(false); const camOpen = ref(false); const pin = ref(''); const why = ref(''); const where = ref(''); const done = ref<any>(null);
const selfie = ref(''); const selfieBlob = ref<Blob | null>(null); let pos: { lat: number; lng: number; accuracy: number } | null = null;
function openPunch() {
  punchOpen.value = true; done.value = null; why.value = ''; pin.value = ''; pos = null;
  if (me.value?.phone_check !== 'network' && navigator.geolocation) {
    where.value = t('بنحدد مكانك…');
    navigator.geolocation.getCurrentPosition((p) => { pos = { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }; where.value = t('مكانك اتحدد (دقة {0} متر)', [Math.round(p.coords.accuracy)]); },
      () => { where.value = me.value?.phone_check === 'place' ? t('افتح الـ Location واسمح للصفحة تشوف مكانك.') : t('مكانك مش متاح؛ هنعتمد على واي فاي المحل.'); }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
  } else where.value = '';
  if (me.value?.photo_on_punch && !selfieBlob.value) camOpen.value = true;
}
function gotSelfie(b: Blob) { selfieBlob.value = b; if (selfie.value) URL.revokeObjectURL(selfie.value); selfie.value = URL.createObjectURL(b); }
function closePunch() { punchOpen.value = false; if (done.value) { selfieBlob.value = null; if (selfie.value) URL.revokeObjectURL(selfie.value); selfie.value = ''; } }
async function sendPunch() {
  busy.value = true; why.value = '';
  try {
    let photo: string | null = null;
    if (selfieBlob.value) photo = (await call('POST', '/photo', undefined, selfieBlob.value)).media_id;
    done.value = await call('POST', '/punch', { pin: pin.value, photo_id: photo, lat: pos?.lat ?? null, lng: pos?.lng ?? null, accuracy: pos?.accuracy ?? null });
    await load();
  } catch (e: any) { why.value = e.status === 429 ? t('محاولات غلط كتير. استنى دقيقة.') : e.message; } finally { busy.value = false; }
}

/* leave */
const leaveOpen = ref(false); const lv = reactive({ kind: 'casual', from: '', to: '', reason: '' });
watch(() => lv.from, (v) => { if (v && (!lv.to || lv.to < v)) lv.to = v; });
async function askLeave() {
  busy.value = true;
  try { const r = await call('POST', '/leave', { kind: lv.kind, from: lv.from, to: lv.to, reason: lv.reason || null }); leaveOpen.value = false; toast.success(t('طلبك {0} اتبعت للمدير', [r.code])); await load(); }
  catch (e: any) { toast.error(e.message); } finally { busy.value = false; }
}

onMounted(async () => {
  document.title = t('الحضور');
  const fromUrl = String(route.params.token || '');
  if (fromUrl) { try { localStorage.setItem(KEY, fromUrl); } catch { /* private mode */ } router.replace('/e'); }
  try { token = fromUrl || localStorage.getItem(KEY) || ''; } catch { token = fromUrl; }
  if (!token) { state.value = 'nolink'; return; }
  await load();
});
</script>
<style>
.sa{min-height:100vh;background:var(--bg);padding:16px;max-width:520px;margin:0 auto;display:flex;flex-direction:column;gap:14px}
.sa-center{min-height:70vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px}
.sa-head{display:flex;align-items:center;gap:12px;padding:4px 2px}
.sa-card{background:var(--tile);border:1px solid var(--line);border-radius:var(--r-3);padding:16px}
.sa-card h2{font-size:var(--fs-lg,18px);margin:0}
.sa-today{display:flex;flex-direction:column;gap:10px;align-items:stretch;text-align:center}
.sa-big{height:64px!important;font-size:20px!important}
.sa-days{display:flex;flex-direction:column;margin-top:8px}
.sa-day{display:grid;grid-template-columns:80px auto 1fr;gap:8px;align-items:center;padding:8px 0;border-bottom:1px solid var(--line)}
.sa-day .num{text-align:end}
.sa-selfie{display:flex;flex-direction:column;align-items:center;gap:6px}
.sa-selfie img{width:160px;height:160px;border-radius:50%;object-fit:cover;border:3px solid var(--brand)}
.sa-ok{width:64px;height:64px;border-radius:50%;background:var(--good);color:#fff;display:grid;place-items:center}
</style>
