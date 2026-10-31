<template>
  <figure class="ps" :class="[size, status]">
    <div class="ps-frame">
      <div class="ps-sheet" :style="{ aspectRatio: ratio }">
        <img v-if="src && !broken" :src="src" :alt="$t('البروفة')" loading="lazy" @error="broken = true" />
        <span v-else class="ps-ph" aria-hidden="true"><UiIcon :name="src ? 'image' : 'file'" :size="size === 'sm' ? 20 : 28" /><span v-if="!src && status === 'approved'">{{ $t('موافقة مسجّلة من غير صورة') }}</span></span>
      </div>
      <i v-for="c in CROPS" :key="c" class="ps-crop" :class="c" aria-hidden="true"></i>
      <span v-if="stamp" class="ps-stamp" :class="status">{{ stamp }}</span>
    </div>
    <figcaption v-if="size !== 'sm' || cap">
      <span v-if="version" class="ps-v">{{ $t('النسخة {0}', [version]) }}</span>
      <span v-if="w && h" class="ps-size num" dir="ltr">{{ w }} × {{ h }} {{ $t('سم') }}</span>
    </figcaption>
  </figure>
</template>
<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { UiIcon } from '../../ui';
import { t } from '../../i18n';
/**
 * The print shop's one bold thing: the design inside a printer's frame — crop marks at the four corners, its size
 * written under it — and a stamp that says where it stands: «اتوافق عليها» in green, «عايز تعديل» in amber.
 * It is the same sheet in the job, in the customer's app while they decide, and on the printed quote.
 */
const p = withDefaults(defineProps<{ src?: string | null; w?: number | null; h?: number | null; status?: string | null; version?: number | null; size?: 'sm' | 'md' | 'lg'; cap?: boolean }>(), { size: 'md' });
const CROPS = ['tl-h', 'tl-v', 'tr-h', 'tr-v', 'bl-h', 'bl-v', 'br-h', 'br-v'];
const broken = ref(false);
watch(() => p.src, () => { broken.value = false; });
const ratio = computed(() => { const w = Number(p.w) || 0, h = Number(p.h) || 0; return w > 0 && h > 0 ? Math.min(2.6, Math.max(0.4, w / h)) : 1.4; });
const stamp = computed(() => (p.status === 'approved' ? t('اتوافق عليها') : p.status === 'changes' ? t('عايز تعديل') : p.status === 'sent' ? t('مستنية موافقة العميل') : ''));
</script>
<style>
.ps{margin:0;display:flex;flex-direction:column;gap:6px;width:100%;max-width:340px}
.ps.sm{max-width:132px}.ps.lg{max-width:520px}
.ps-frame{position:relative;padding:14px}
.ps.sm .ps-frame{padding:9px}
.ps-sheet{position:relative;width:100%;background:repeating-conic-gradient(var(--tile-2) 0 25%,var(--tile) 0 50%) 0 0/16px 16px;border:1px solid var(--line-strong);box-shadow:var(--shadow-1);overflow:hidden;display:grid;place-items:center}
.ps-sheet img{width:100%;height:100%;object-fit:contain;display:block;background:#fff}
.ps-ph{display:flex;flex-direction:column;align-items:center;gap:6px;color:var(--ink-3);font-size:12px;text-align:center;padding:8px}
.ps-crop{position:absolute;background:var(--ink-2)}
.ps-crop.tl-h{top:14px;left:0;width:10px;height:1.5px}.ps-crop.tl-v{left:14px;top:0;height:10px;width:1.5px}
.ps-crop.tr-h{top:14px;right:0;width:10px;height:1.5px}.ps-crop.tr-v{right:14px;top:0;height:10px;width:1.5px}
.ps-crop.bl-h{bottom:14px;left:0;width:10px;height:1.5px}.ps-crop.bl-v{left:14px;bottom:0;height:10px;width:1.5px}
.ps-crop.br-h{bottom:14px;right:0;width:10px;height:1.5px}.ps-crop.br-v{right:14px;bottom:0;height:10px;width:1.5px}
.ps.sm .ps-crop.tl-h,.ps.sm .ps-crop.tr-h{top:9px}.ps.sm .ps-crop.bl-h,.ps.sm .ps-crop.br-h{bottom:9px}
.ps.sm .ps-crop.tl-v,.ps.sm .ps-crop.bl-v{left:9px}.ps.sm .ps-crop.tr-v,.ps.sm .ps-crop.br-v{right:9px}
.ps.sm .ps-crop{transform:scale(.7)}
.ps-stamp{position:absolute;inset-inline-end:8%;bottom:14%;transform:rotate(-9deg);padding:3px 12px;border:2.5px solid currentColor;border-radius:6px;font-weight:800;font-size:14px;letter-spacing:.02em;background:color-mix(in srgb,var(--tile) 82%,transparent);backdrop-filter:blur(1px);white-space:nowrap}
.ps.sm .ps-stamp{font-size:10px;padding:1px 6px;border-width:2px}
.ps-stamp.approved{color:var(--ok)}.ps-stamp.changes{color:var(--warn)}.ps-stamp.sent{color:var(--ink-2);border-style:dashed;font-weight:700;font-size:11px;transform:none;inset-inline-end:6%;bottom:6%;padding:1px 8px;border-width:1.5px}
.ps figcaption{display:flex;justify-content:space-between;gap:8px;font-size:12px;color:var(--ink-2)}
.ps-size{font-variant-numeric:tabular-nums}
</style>
