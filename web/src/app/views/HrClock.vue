<template>
  <main class="hk" @keydown="onKey" tabindex="-1" ref="root">
    <header class="hk-top">
      <span class="hk-store"><UiIcon name="store" :size="18" />{{ boot?.store || '' }}</span>
      <RouterLink to="/hr" class="hk-exit"><UiIcon name="close" :size="16" />{{ $t('خروج من الشاشة') }}</RouterLink>
    </header>

    <div class="hk-body">
      <!-- the clock and the camera -->
      <section class="hk-side">
        <div class="hk-time" aria-live="off">
          <strong class="num">{{ clock.hm }}</strong><span>{{ clock.ap }}</span>
        </div>
        <p class="hk-date">{{ clock.date }}</p>
        <div v-if="boot?.photo_on_punch" class="hk-cam" :class="{ off: !camLive }">
          <video ref="video" autoplay playsinline muted></video>
          <span v-if="!camLive" class="hk-cam-note"><UiIcon name="camera" :size="22" />{{ camWhy || $t('بنفتح الكاميرا…') }}</span>
          <span v-else class="hk-cam-badge"><span class="hk-rec"></span>{{ $t('الكاميرا بتصوّرك وقت التأكيد') }}</span>
        </div>
        <div v-if="boot?.recent?.length" class="hk-recent">
          <span class="hk-recent-h">{{ $t('آخر البصمات') }}</span>
          <div v-for="(r, i) in boot.recent.slice(0, 5)" :key="i" class="hk-recent-row">
            <span class="hk-dot" :class="r.kind"></span><span class="grow">{{ r.name }}</span><span class="t-3">{{ r.kind === 'in' ? $t('حضور') : $t('انصراف') }} · {{ fmtTime(r.at) }}</span>
          </div>
        </div>
      </section>

      <!-- the PIN pad, or what happened -->
      <section class="hk-card" :class="result ? 'is-result ' + result.tone : ''">
        <template v-if="!result">
          <h1>{{ $t('إثبات حضور وانصراف') }}</h1>
          <p class="hk-hint">{{ busy ? $t('لحظة…') : $t('اكتب رقمك السري') }}</p>
          <div class="hk-dots" :class="{ shake }" role="status" :aria-label="$t('{0} رقم', [pin.length])">
            <span v-for="i in 6" :key="i" :class="{ on: i <= pin.length, extra: i > 4 }"></span>
          </div>
          <p class="hk-err" role="alert">{{ err }}</p>
          <div class="hk-pad">
            <button v-for="d in ['1','2','3','4','5','6','7','8','9']" :key="d" type="button" class="hk-key" :disabled="busy" @click="press(d)">{{ d }}</button>
            <button type="button" class="hk-key fn" :disabled="busy || !pin" :aria-label="$t('امسح رقم')" @click="back"><UiIcon name="arrow-right" :size="26" /></button>
            <button type="button" class="hk-key" :disabled="busy" @click="press('0')">0</button>
            <button type="button" class="hk-key ok" :disabled="busy || pin.length < 4" :aria-label="$t('تأكيد')" @click="submit"><UiIcon :name="busy ? 'spinner' : 'check'" :size="28" :class="{ spin: busy }" /></button>
          </div>
          <p v-if="boot && boot.people.with_pin < boot.people.n" class="hk-foot">{{ $t('{0} موظف لسه مالهمش رقم سري. المدير يعمله من صفحة الموظف.', [boot.people.n - boot.people.with_pin]) }}</p>
        </template>
        <div v-else class="hk-res" role="status" aria-live="assertive" @click="reset">
          <div class="hk-face">
            <img v-if="result.shot" :src="result.shot" alt="" />
            <span v-else>{{ initials(result.name) }}</span>
          </div>
          <span class="hk-res-icon"><UiIcon :name="result.kind === 'in' ? 'check' : 'door'" :size="30" /></span>
          <h2>{{ result.kind === 'in' ? $t('أهلاً يا {0}', [first(result.name)]) : $t('مع السلامة يا {0}', [first(result.name)]) }}</h2>
          <p class="hk-res-line">{{ result.repeat ? $t('اتسجلت قبل كده من شوية') : result.kind === 'in' ? $t('حضور {0}', [fmtTime(result.at)]) : $t('انصراف {0}', [fmtTime(result.at)]) }}</p>
          <p v-if="result.late_min" class="hk-res-late">{{ $t('متأخر {0} — ميعادك {1}', [fmtMinutes(result.late_min), time12(result.shift_start)]) }}</p>
          <p v-else-if="result.kind === 'out' && result.first_in" class="hk-res-sub">{{ $t('حضرت {0}', [time12(result.first_in)]) }}</p>
          <p class="hk-res-sub t-3">{{ $t('اضغط في أي حتة عشان اللي بعدك') }}</p>
        </div>
      </section>
    </div>
  </main>
</template>
<script setup lang="ts">
import { onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import { UiIcon, fmtTime } from '../../ui';
import { api, errText } from '../../api';
import { t } from '../../i18n';
import { dateLocale } from '../../i18n';
import { fmtMinutes, initials, time12 } from '../hr';
import '../hr.css';

/**
 * The shop's clock-in screen («إثبات حضور»): a PIN pad anyone can reach, the time, and the camera that takes the person's photo
 * the moment they confirm — so the owner sees who really clocked in. In or out follows the person's last punch; a second tap
 * within two minutes counts once. Opened on a signed-in shop PC or tablet; it never shows a list of people or their numbers.
 */
const root = ref<HTMLElement | null>(null); const video = ref<HTMLVideoElement | null>(null);
const boot = ref<any>(null); const pin = ref(''); const busy = ref(false); const err = ref(''); const shake = ref(false);
const result = ref<any>(null); const camLive = ref(false); const camWhy = ref('');
const clock = reactive({ hm: '', ap: '', date: '' });
let stream: MediaStream | null = null; let tick: any = null; let resetTimer: any = null; let idle: any = null;

function draw() {
  const d = new Date();
  const h = d.getHours(), m = d.getMinutes();
  clock.hm = `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')}`; clock.ap = h < 12 ? t('صباحًا') : t('مساءً');
  clock.date = d.toLocaleDateString(dateLocale(), { weekday: 'long', day: 'numeric', month: 'long' });
}
async function load() { try { boot.value = await api.get('/api/v1/hr/clock/boot'); } catch (e) { err.value = errText(e); } }
async function camera() {
  if (!boot.value?.photo_on_punch) return;
  if (!navigator.mediaDevices?.getUserMedia) { camWhy.value = t('الجهاز ده مالوش كاميرا متاحة. البصمة هتتسجل من غير صورة.'); return; }
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 960 } }, audio: false });
    if (video.value) { video.value.srcObject = stream; await video.value.play().catch(() => undefined); }
    camLive.value = true;
  } catch (e: any) { camWhy.value = e?.name === 'NotFoundError' ? t('مفيش كاميرا متوصلة بالجهاز ده. البصمة بتتسجل من غير صورة، ولو وصّلت كاميرا افتح الشاشة تاني.') : t('مقدرناش نفتح الكاميرا. اسمح للبرنامج يستخدمها، والبصمة هتتسجل من غير صورة لحد كده.'); }
}
function snap(): Promise<Blob | null> {
  const v = video.value;
  if (!camLive.value || !v || !v.videoWidth) return Promise.resolve(null);
  const w = Math.min(640, v.videoWidth), h = Math.round((v.videoHeight / v.videoWidth) * w);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  c.getContext('2d')!.drawImage(v, 0, 0, w, h);
  return new Promise((r) => c.toBlob((b) => r(b), 'image/jpeg', 0.85));
}
function press(d: string) { if (busy.value || result.value) return; err.value = ''; if (pin.value.length < 6) pin.value += d; bump(); }
function back() { pin.value = pin.value.slice(0, -1); bump(); }
/** a PIN half typed and left is cleared after a while, so the next person does not start on it */
function bump() { clearTimeout(idle); idle = setTimeout(() => { pin.value = ''; }, 20000); }
async function submit() {
  if (busy.value || pin.value.length < 4) return;
  busy.value = true; err.value = '';
  try {
    const shot = await snap();
    let photoId: string | null = null; let shotUrl: string | null = null;
    if (shot) { shotUrl = URL.createObjectURL(shot); try { photoId = (await api.upload('/api/v1/hr/clock/photo', shot, 'clock.jpg')).media_id; } catch { photoId = null; } }
    const r = await api.post('/api/v1/hr/clock', { pin: pin.value, photo_id: photoId });
    result.value = { ...r, shot: shotUrl, tone: r.late_min ? 'late' : r.kind === 'in' ? 'in' : 'out' };
    pin.value = '';
    load();
    clearTimeout(resetTimer); resetTimer = setTimeout(reset, r.late_min ? 6000 : 4500);
  } catch (e: any) {
    err.value = e?.status === 429 ? t('محاولات غلط كتير. استنى دقيقة وجرّب تاني.') : errText(e);
    pin.value = ''; shake.value = true; setTimeout(() => { shake.value = false; }, 500);
  } finally { busy.value = false; }
}
function reset() { if (result.value?.shot) URL.revokeObjectURL(result.value.shot); result.value = null; clearTimeout(resetTimer); root.value?.focus(); }
function first(name: string) { return String(name || '').trim().split(/\s+/)[0]; }
function onKey(e: KeyboardEvent) {
  if (result.value) { if (e.key === 'Enter' || e.key === 'Escape' || e.key === ' ') reset(); return; }
  if (/^[0-9]$/.test(e.key)) press(e.key);
  else if (e.key === 'Backspace') back();
  else if (e.key === 'Enter') submit();
  else if (e.key === 'Escape') pin.value = '';
}
onMounted(async () => {
  draw(); tick = setInterval(draw, 5000);
  document.title = t('إثبات حضور');
  await load(); await camera();
  root.value?.focus();
});
onBeforeUnmount(() => { clearInterval(tick); clearTimeout(resetTimer); clearTimeout(idle); stream?.getTracks().forEach((x) => x.stop()); });
</script>
