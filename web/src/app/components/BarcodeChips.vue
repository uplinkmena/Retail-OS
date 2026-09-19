<template>
  <div class="stack sm-gap">
    <div class="row">
      <ChipsInput :model-value="modelValue" mono :max="10" :placeholder="$t('امسح الباركود أو اكتبه واضغط Enter')" class="grow" @update:model-value="(v: string[]) => emit('update:modelValue', v)" />
      <UiButton variant="ghost" icon="barcode" @click="emit('generate')">{{ $t('باركود داخلي') }}</UiButton>
    </div>
    <p v-if="bad.length" class="caption t-bad">{{ $t('الكود {0} مش باركود قياسي (رقم التحقق غلط). هيتسجل ككود داخلي لمحلك بس.', [bad.join('، ')]) }}</p>
  </div>
</template>
<script setup lang="ts">
import { computed } from 'vue';
import ChipsInput from './ChipsInput.vue';
import { UiButton } from '../../ui';
import { isGtin } from '../../lib/barcode';
const props = defineProps<{ modelValue: string[] }>();
const emit = defineEmits(['update:modelValue', 'generate']);
/** Numeric codes that look like EAN/UPC but fail the check digit are usually typos: say so before saving. */
const bad = computed(() => props.modelValue.filter((c) => /^\d{8}$|^\d{12,13}$/.test(c) && !isGtin(c)));
</script>
