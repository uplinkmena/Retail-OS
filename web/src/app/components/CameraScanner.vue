<template>
  <UiModal :open="open" :title="$t('امسح بالكاميرا')" size="md" @close="stop(); $emit('close')">
    <div class="cs stack">
      <div v-if="live" class="cs-view">
        <video ref="video" class="cs-video" playsinline muted autoplay></video>
        <span class="cs-frame" :class="{ hit: flash }" aria-hidden="true"></span>
        <span class="cs-hint">{{ $t('خلّي الباركود جوه المربع') }}</span>
      </div>
      <div v-else class="cs-photo stack">
        <p class="sm t-2" style="margin:0">{{ why }}</p>
        <label class="ui-btn primary cs-shoot"><UiIcon name="camera" :size="18" />{{ $t('صوّر الباركود') }}<input type="file" accept="image/*" capture="environment" class="sr-only" @change="photo" /></label>
      </div>
      <p v-if="last" class="cs-last" role="status" aria-live="polite"><strong>{{ last.title }}</strong><span v-if="last.detail" class="caption t-2">{{ last.detail }}</span></p>
      <p v-else-if="reading" class="caption t-3" role="status">{{ $t('بيقرا…') }}</p>
      <form class="row" style="gap:8px" @submit.prevent="typed">
        <UiInput v-model="manual" class="grow" inputmode="numeric" :placeholder="$t('أو اكتب الباركود')" :aria-label="$t('الباركود')" dir="ltr" />
        <UiButton type="submit" variant="outline" :disabled="!manual.trim()">{{ $t('ضيف') }}</UiButton>
      </form>
    </div>
  </UiModal>
</template>
<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { UiButton, UiIcon, UiInput, UiModal } from '../../ui';
import { decodeImageData } from '../../lib/ean-decode';
import { prepareImage } from '../../lib/image';
import { t } from '../../i18n';

/**
 * A phone's camera as a barcode scanner. Live, when the browser allows the camera here (https, or this PC): the phone's own
 * barcode reader when it has one, else the program's (EAN-13, UPC-A, EAN-8), a few times a second. Otherwise a photo of the
 * barcode, read the same way. Each code read once (the same code again needs a second and a half), with a beep and a buzz.
 */
const props = defineProps<{ open: boolean; feedback?: { title: string; detail?: string } | null }>();
const emit = defineEmits<{ (e: 'close'): void; (e: 'code', code: string): void }>();
const video = ref<HTMLVideoElement | null>(null);
const live = ref(false); const why = ref(''); const flash = ref(false); const reading = ref(false); const manual = ref('');
const last = ref<{ title: string; detail?: string } | null>(null);
watch(() => props.feedback, (f) => { if (f) last.value = f; });
let stream: MediaStream | null = null; let timer: any = null; let detector: any = null; let lastCode = ''; let lastAt = 0;
const canvas = document.createElement('canvas');

function beep() {
  try { const a = new AudioContext(); const o = a.createOscillator(); const g = a.createGain(); o.frequency.value = 1320; g.gain.value = 0.08; o.connect(g); g.connect(a.destination); o.start(); setTimeout(() => { o.stop(); a.close(); }, 110); } catch { /* no sound here */ }
  try { navigator.vibrate?.(60); } catch { /* no buzz here */ }
}
function got(code: string) {
  const now = Date.now();
  if (code === lastCode && now - lastAt < 1500) return;
  lastCode = code; lastAt = now; flash.value = true; setTimeout(() => (flash.value = false), 400);
  beep(); last.value = { title: code, detail: t('بيدوّر…') }; emit('code', code);
}
async function frame() {
  const v = video.value; if (!v || v.readyState < 2) return;
  try {
    if (detector) { const r = await detector.detect(v); if (r?.[0]?.rawValue) got(String(r[0].rawValue)); return; }
    const w = Math.min(960, v.videoWidth); const h = Math.round((v.videoHeight * w) / v.videoWidth);
    canvas.width = w; canvas.height = h; const g = canvas.getContext('2d', { willReadFrequently: true })!; g.drawImage(v, 0, 0, w, h);
    const code = decodeImageData(g.getImageData(0, Math.floor(h * 0.25), w, Math.floor(h * 0.5)));
    if (code) got(code);
  } catch { /* the next frame */ }
}
async function start() {
  last.value = null; lastCode = '';
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) { live.value = false; why.value = t('الكاميرا المباشرة محتاجة رابط https. صوّر الباركود وهيتقري من الصورة.'); return; }
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } }, audio: false });
    live.value = true; await nextTick();
    if (video.value) { video.value.srcObject = stream; await video.value.play().catch(() => undefined); }
    const BD = (window as any).BarcodeDetector;
    if (BD) { try { detector = new BD({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'qr_code'] }); } catch { detector = null; } }
    timer = setInterval(frame, detector ? 250 : 180);
  } catch { live.value = false; why.value = t('الموبايل مرضيش يفتح الكاميرا. اسمح بالكاميرا للمتصفح، أو صوّر الباركود.'); }
}
function stop() { clearInterval(timer); timer = null; stream?.getTracks().forEach((x) => x.stop()); stream = null; detector = null; }
async function photo(e: Event) {
  const file = (e.target as HTMLInputElement).files?.[0]; (e.target as HTMLInputElement).value = ''; if (!file) return;
  reading.value = true;
  try {
    const blob = await prepareImage(file, 1600);
    const bmp = await createImageBitmap(blob);
    const w = Math.min(1400, bmp.width); const h = Math.round((bmp.height * w) / bmp.width);
    canvas.width = w; canvas.height = h; const g = canvas.getContext('2d', { willReadFrequently: true })!; g.drawImage(bmp, 0, 0, w, h);
    const code = decodeImageData(g.getImageData(0, 0, w, h));
    if (code) got(code); else last.value = { title: t('مقدرتش أقرا الباركود'), detail: t('قرّب الموبايل، وخلّي الباركود مستقيم ومنوّر، وصوّر تاني.') };
  } catch { last.value = { title: t('مقدرتش أفتح الصورة') }; } finally { reading.value = false; }
}
function typed() { const c = manual.value.trim(); if (!c) return; manual.value = ''; lastCode = ''; got(c); }
watch(() => props.open, (o) => { if (o) start(); else stop(); });
onBeforeUnmount(stop);
</script>
<style>
.cs-view{position:relative;border-radius:var(--r-2);overflow:hidden;background:#000;aspect-ratio:4/3}
.cs-video{width:100%;height:100%;object-fit:cover;display:block}
.cs-frame{position:absolute;inset:25% 8%;border:3px solid rgba(255,255,255,.85);border-radius:12px;box-shadow:0 0 0 9999px rgba(0,0,0,.35);transition:border-color .15s}
.cs-frame.hit{border-color:#22C55E}
.cs-hint{position:absolute;inset:auto 0 10px;text-align:center;color:#fff;font-size:var(--fs-sm);text-shadow:0 1px 2px #000}
.cs-photo{align-items:flex-start}
.cs-shoot{min-height:52px;font-size:var(--fs-body)}
.cs-last{margin:0;padding:10px 14px;border-radius:var(--r-2);background:var(--tile-2);display:flex;flex-direction:column;gap:2px}
@media (prefers-reduced-motion:reduce){.cs-frame{transition:none}}
</style>
