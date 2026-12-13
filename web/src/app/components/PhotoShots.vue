<template>
  <div class="ps">
    <div class="ps-row">
      <span v-for="(p, i) in modelValue" :key="p.id" class="ps-thumb">
        <button type="button" class="ps-open" :aria-label="$t('افتح صورة {0}', [i + 1])" @click="view = p"><img :src="p.sm" alt="" loading="lazy" /></button>
        <button v-if="removable" type="button" class="ps-x" :aria-label="$t('شيل الصورة')" @click="remove(i)"><UiIcon name="close" :size="12" /></button>
      </span>
      <template v-if="canAdd && modelValue.length < max">
        <UiButton size="sm" variant="outline" icon="camera" :loading="busy" @click="camOpen = true">{{ $t('صوّر') }}</UiButton>
        <label class="ui-btn sm outline ps-file"><UiIcon name="image" :size="14" /><span>{{ $t('اختار صورة') }}</span><input type="file" accept="image/*" :disabled="busy" @change="picked" /></label>
      </template>
      <span v-if="!modelValue.length && !canAdd" class="caption t-3">{{ $t('مفيش صور') }}</span>
    </div>
    <CameraShot :open="camOpen" :title="title" @close="camOpen = false" @shot="(b: Blob) => upload(b, 'camera.jpg')" />
    <UiModal :open="!!view" :title="title || $t('الصورة')" size="lg" @close="view = null">
      <img v-if="view" class="ps-big" :src="view.md || view.sm" alt="" />
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { ref } from 'vue';
import { UiButton, UiIcon, UiModal, toast } from '../../ui';
import { api, errText } from '../../api';
import { prepareImage } from '../../lib/image';
import CameraShot from './CameraShot.vue';

type Shot = { id: string; sm: string; md?: string };
/**
 * Optional photos (a used device, the seller's ID card): from the camera or a file, made smaller here, stored privately by the server
 * and handed back as ids. `upload` is the door they go through; `added` hears each new one (the device page saves it at once).
 */
const props = withDefaults(defineProps<{ modelValue: Shot[]; upload: string; max?: number; title?: string; removable?: boolean; canAdd?: boolean }>(), { max: 6, removable: true, canAdd: true });
const emit = defineEmits<{ (e: 'update:modelValue', v: Shot[]): void; (e: 'added', id: string): void }>();
const busy = ref(false); const camOpen = ref(false); const view = ref<Shot | null>(null);
async function upload(blob: Blob, name: string) {
  busy.value = true;
  try {
    const small = await prepareImage(new File([blob], name, { type: blob.type || 'image/jpeg' }), 2000);
    const r = await api.upload(props.upload, small, name);
    emit('update:modelValue', [...props.modelValue, { id: r.media_id, sm: r.sm, md: r.sm.replace(/\/sm$/, '/md') }]);
    emit('added', r.media_id);
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
function picked(e: Event) {
  const input = e.target as HTMLInputElement; const f = input.files?.[0]; input.value = '';
  if (f) void upload(f, f.name);
}
function remove(i: number) { const v = [...props.modelValue]; v.splice(i, 1); emit('update:modelValue', v); }
</script>
<style>
.ps-row{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.ps-thumb{position:relative;width:64px;height:64px;border-radius:var(--r-2);overflow:hidden;border:1px solid var(--line);background:var(--tile-2)}
.ps-open{display:block;width:100%;height:100%;padding:0;border:0;background:none;cursor:zoom-in}
.ps-open img{width:100%;height:100%;object-fit:cover;display:block}
.ps-x{position:absolute;top:2px;inset-inline-end:2px;width:24px;height:24px;border-radius:50%;border:0;background:rgba(0,0,0,.65);color:#fff;display:grid;place-items:center;cursor:pointer}
.ps-file{position:relative;overflow:hidden;cursor:pointer}
.ps-file:focus-within{outline:2px solid var(--brand);outline-offset:2px}
.ps-file input{position:absolute;inset:0;opacity:0;cursor:pointer}
.ps-big{display:block;max-width:100%;max-height:70vh;margin:0 auto;border-radius:var(--r-2)}
</style>
