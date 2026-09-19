<template><textarea :id="id" class="ui-control" :class="{ mono }" :value="modelValue ?? ''" :rows="rows || 3" :placeholder="placeholder" :disabled="disabled" :dir="mono ? 'ltr' : undefined" @input="$emit('update:modelValue', ($event.target as HTMLTextAreaElement).value)"></textarea></template>
<script setup lang="ts">
defineProps<{ modelValue?: string | null; rows?: number; placeholder?: string; disabled?: boolean; mono?: boolean; id?: string }>();
defineEmits(['update:modelValue']);
</script>
