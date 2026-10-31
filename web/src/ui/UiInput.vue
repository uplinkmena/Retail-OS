<template>
  <div class="ui-input-wrap" :class="{ 'has-icon': icon, 'has-action': type === 'password' }">
    <UiIcon v-if="icon" :name="icon" :size="16" class="ui-input-icon" />
    <input :id="id" class="ui-control" :class="{ mono }" :type="type === 'password' && shown ? 'text' : type" :value="modelValue" :placeholder="placeholder" :disabled="disabled" :required="required" :autocomplete="autocomplete" :inputmode="inputmode" :aria-invalid="invalid || undefined" :aria-describedby="describedby" :aria-label="ariaLabel" :dir="mono ? 'ltr' : undefined" @input="$emit('update:modelValue', ($event.target as HTMLInputElement).value)" @keydown.enter="$emit('enter')" />
    <button v-if="type === 'password'" type="button" class="ui-input-action" :aria-label="shown ? $t('إخفاء كلمة المرور') : $t('إظهار كلمة المرور')" @click="shown = !shown"><UiIcon :name="shown ? 'eye-off' : 'eye'" :size="16" /></button>
  </div>
</template>
<script setup lang="ts">
import { ref } from 'vue';
import UiIcon from './UiIcon.vue';
withDefaults(defineProps<{ modelValue?: string | number | null; type?: string; placeholder?: string; disabled?: boolean; required?: boolean; mono?: boolean; icon?: string; id?: string; autocomplete?: string; inputmode?: any; invalid?: boolean; describedby?: string; ariaLabel?: string }>(), { type: 'text' });
defineEmits(['update:modelValue', 'enter']);
const shown = ref(false);
</script>
<style>
.ui-input-wrap{position:relative;display:flex;align-items:center}
/* physical sides: a mono (dir=ltr) input inside an RTL page must still leave room where the icon really is */
[dir="rtl"] .ui-input-wrap.has-icon .ui-control{padding-right:36px}
[dir="ltr"] .ui-input-wrap.has-icon .ui-control{padding-left:36px}
[dir="rtl"] .ui-input-wrap.has-action .ui-control{padding-left:40px}
[dir="ltr"] .ui-input-wrap.has-action .ui-control{padding-right:40px}
.ui-input-icon{position:absolute;inset-inline-start:12px;top:50%;transform:translateY(-50%);color:var(--ink-3);pointer-events:none}
.ui-input-action{position:absolute;inset-inline-end:4px;width:32px;height:32px;display:grid;place-items:center;color:var(--ink-2)}
.ui-input-action:hover{background:var(--tile-2);color:var(--ink)}
</style>
