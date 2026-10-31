<template>
  <span class="cplate" :class="[size, { empty: !filled }]" dir="rtl" role="img" :aria-label="filled ? $t('لوحة {0}', [plateText(letters, numbers)]) : $t('من غير لوحة')">
    <span class="cplate-band" aria-hidden="true"><span>مصر</span><span>EGYPT</span></span>
    <span class="cplate-body" aria-hidden="true">
      <template v-if="filled"><span class="cplate-l">{{ plateLetters(letters) }}</span><span class="cplate-n">{{ arDigits(String(numbers || '').replace(/\s+/g, '')) }}</span></template>
      <span v-else class="cplate-none">{{ $t('من غير لوحة') }}</span>
    </span>
  </span>
</template>
<script setup lang="ts">
import { computed } from 'vue';
import { arDigits, plateLetters, plateText } from '../parts';
/**
 * A customer's car, the way the street knows it: an Egyptian plate — the light-blue band «مصر EGYPT» over the
 * letters and the Arabic digits. It is the parts shop's one bold thing; everything around it stays quiet.
 * A plate is white in the dark theme too, because a plate is white.
 */
const p = withDefaults(defineProps<{ letters?: string | null; numbers?: string | null; size?: 'sm' | 'md' | 'lg' }>(), { size: 'md' });
const filled = computed(() => !!(String(p.letters || '').trim() || String(p.numbers || '').trim()));
</script>
<style>
.cplate{--pw:150px;display:inline-flex;flex-direction:column;width:var(--pw);aspect-ratio:2.15/1;flex:none;background:#fdfdfb;color:#111;border:2px solid #1d2024;border-radius:calc(var(--pw) * .045);
  overflow:hidden;box-shadow:inset 0 0 0 1px #fff, 0 1px 0 rgba(0,0,0,.08);font-family:inherit;line-height:1;user-select:none}
.cplate.sm{--pw:104px;border-width:1.5px}
.cplate.lg{--pw:236px;border-width:3px}
.cplate-band{display:flex;justify-content:space-between;align-items:center;height:30%;padding:0 9%;background:#8ec5ec;border-bottom:1.5px solid #1d2024;
  font-size:calc(var(--pw) * .085);font-weight:700;letter-spacing:.04em}
.cplate-band span:last-child{font-family:Arial, Helvetica, sans-serif;font-size:calc(var(--pw) * .07);letter-spacing:.12em}
.cplate-body{flex:1;display:grid;grid-template-columns:1fr 1fr;align-items:center;font-weight:700;font-size:calc(var(--pw) * .15);white-space:nowrap}
.cplate-l,.cplate-n{text-align:center;padding:0 4%}
.cplate-l{border-inline-end:1.5px solid #1d2024;height:100%;display:grid;place-items:center;word-spacing:-.05em}
.cplate-n{letter-spacing:.06em;font-feature-settings:"tnum"}
.cplate.empty{background:transparent;border-style:dashed;border-color:var(--line-strong);color:var(--ink-3);box-shadow:none}
.cplate.empty .cplate-band{background:var(--tile-2);border-color:var(--line-strong);color:var(--ink-3)}
.cplate.empty .cplate-body{grid-template-columns:1fr}
.cplate-none{text-align:center;font-weight:400;font-size:calc(var(--pw) * .09)}
</style>
