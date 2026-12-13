<template>
  <UiModal :open="open" :title="title || $t('صوّر')" @close="close">
    <div class="cs-wrap">
      <video ref="video" class="cs-video" :class="{ mirror: front }" autoplay playsinline muted></video>
      <p v-if="why" class="caption ug-warn">{{ why }}</p>
    </div>
    <template #footer>
      <UiButton variant="primary" icon="camera" :disabled="!live" @click="snap">{{ $t('صوّر') }}</UiButton>
      <UiButton v-if="cams > 1" variant="ghost" icon="refresh" @click="flip">{{ $t('الكاميرا التانية') }}</UiButton>
      <UiButton variant="ghost" @click="close">{{ $t('إلغاء') }}</UiButton>
    </template>
  </UiModal>
</template>
<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { UiButton, UiModal } from '../../ui';
import { t } from '../../i18n';

/**
 * A picture from the PC's webcam or the phone's camera, as a JPEG: the device on the bench, the seller's ID card, a face at the
 * clock-in screen. Nothing is kept here; the page that asked uploads it.
 */
const props = defineProps<{ open: boolean; title?: string; facing?: 'user' | 'environment' }>();
const emit = defineEmits<{ (e: 'close'): void; (e: 'shot', blob: Blob): void }>();
const video = ref<HTMLVideoElement | null>(null); const live = ref(false); const why = ref(''); const cams = ref(0);
const front = ref(props.facing === 'user');
let stream: MediaStream | null = null;
function stop() { stream?.getTracks().forEach((x) => x.stop()); stream = null; live.value = false; }
async function start() {
  stop(); why.value = '';
  if (!navigator.mediaDevices?.getUserMedia) { why.value = t('الجهاز ده مالوش كاميرا متاحة للبرنامج. اختار صورة من الملفات بدلها.'); return; }
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: front.value ? 'user' : 'environment' }, width: { ideal: 1280 } }, audio: false });
    cams.value = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput').length;
    await nextTick();
    if (video.value) { video.value.srcObject = stream; await video.value.play().catch(() => undefined); }
    live.value = true;
  } catch (e: any) { why.value = e?.name === 'NotFoundError' ? t('مفيش كاميرا متوصلة بالجهاز ده. اختار صورة من الملفات.') : t('مقدرناش نفتح الكاميرا. اسمح للبرنامج يستخدمها، أو اختار صورة من الملفات.'); }
}
function flip() { front.value = !front.value; void start(); }
function close() { stop(); emit('close'); }
function snap() {
  const v = video.value; if (!v || !v.videoWidth) return;
  const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight;
  c.getContext('2d')!.drawImage(v, 0, 0);
  c.toBlob((b) => { if (b) { emit('shot', b); close(); } }, 'image/jpeg', 0.9);
}
watch(() => props.open, (o) => { if (o) void start(); else stop(); });
onBeforeUnmount(stop);
</script>
<style>
.cs-wrap{display:flex;flex-direction:column;gap:8px}
.cs-video{width:100%;max-height:60vh;border-radius:var(--r-2);background:#000;object-fit:contain}
.cs-video.mirror{transform:scaleX(-1)}
</style>
