<template>
  <div class="ui-field" :class="{ invalid: !!error }">
    <label v-if="label" :for="id" class="ui-field-label">{{ label }}<span v-if="required" class="req" aria-hidden="true"> *</span></label>
    <slot :id="id" :describedby="hint || error ? id + '-desc' : undefined" :invalid="!!error" />
    <p v-if="error" :id="id + '-desc'" class="ui-field-msg error" role="alert">{{ error }}</p>
    <p v-else-if="hint" :id="id + '-desc'" class="ui-field-msg">{{ hint }}</p>
  </div>
</template>
<script setup lang="ts">
let n = 0;
const props = defineProps<{ label?: string; hint?: string; error?: string; required?: boolean; id?: string }>();
const id = props.id || `f${++n}${Math.random().toString(36).slice(2, 6)}`;
</script>
<style>
.ui-field{display:flex;flex-direction:column;gap:6px;min-width:0}
.ui-field-label{font-size:var(--fs-sm);line-height:var(--lh-sm);font-weight:500;color:var(--ink)}
.ui-field-label .req{color:var(--bad)}
.ui-field-msg{font-size:var(--fs-caption);line-height:var(--lh-caption);color:var(--ink-3)}
.ui-field-msg.error{color:var(--bad)}
.ui-control{width:100%;height:40px;padding:0 12px;border:1px solid var(--line-strong);border-radius:var(--r-2);background:var(--tile);color:var(--ink);font-size:var(--fs-sm);transition:border-color var(--t-fast),box-shadow var(--t-fast)}
.ui-control:hover:not(:disabled){border-color:var(--ink-3)}
.ui-control:focus{border-color:var(--brand);box-shadow:0 0 0 3px var(--brand-ring);outline:none}
.ui-control:disabled{background:var(--tile-2);color:var(--ink-3);cursor:not-allowed}
.ui-control::placeholder{color:var(--ink-3)}
textarea.ui-control{height:auto;min-height:88px;padding:10px 12px;line-height:var(--lh-sm);resize:vertical}
.ui-field.invalid .ui-control{border-color:var(--bad)}
.ui-field.invalid .ui-control:focus{box-shadow:0 0 0 3px color-mix(in srgb,var(--bad) 25%,transparent)}
select.ui-control{appearance:none;background-image:var(--chev);background-size:12px 12px;background-repeat:no-repeat;background-position:left 12px center;padding-left:34px}
[dir="ltr"] select.ui-control{background-position:right 12px center;padding-left:12px;padding-right:34px}
.ui-control.mono{font-family:var(--mono);direction:ltr;text-align:left}
.ui-control.mono::placeholder{font-family:var(--font)}
[dir="rtl"] .ui-control.mono::placeholder{direction:rtl;text-align:right}
</style>
