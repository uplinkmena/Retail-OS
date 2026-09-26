<template>
  <select :id="id" class="ui-control" :value="modelValue" :disabled="disabled" :aria-invalid="invalid || undefined" @change="onChange">
    <option v-if="placeholder" value="" disabled>{{ placeholder }}</option>
    <option v-for="o in options" :key="String(o.value)" :value="o.value" :disabled="o.disabled">{{ o.label }}</option>
  </select>
</template>
<script setup lang="ts">
const props = defineProps<{ modelValue?: any; options: { value: any; label: string; disabled?: boolean }[]; placeholder?: string; disabled?: boolean; id?: string; invalid?: boolean }>();
const emit = defineEmits(['update:modelValue']);
function onChange(e: Event) {
  const v = (e.target as HTMLSelectElement).value;
  const opt = props.options.find((o) => String(o.value) === v);
  emit('update:modelValue', opt ? opt.value : v);
}
</script>
