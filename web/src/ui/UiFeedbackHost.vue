<template>
  <div class="ui-toasts" aria-live="polite" aria-atomic="false">
    <TransitionGroup name="ui-toast">
      <div v-for="t in toasts" :key="t.id" class="ui-toast" :class="t.tone" role="status"><UiIcon :name="t.tone === 'success' ? 'check' : t.tone === 'error' ? 'alert' : 'info'" :size="16" /><span>{{ t.text }}</span></div>
    </TransitionGroup>
  </div>
  <UiModal :open="confirmState.open" :title="confirmState.opts.title" size="sm" @close="settleConfirm(false)">
    <div class="stack" style="gap:10px">
      <p v-if="confirmState.opts.message" class="sm">{{ confirmState.opts.message }}</p>
      <div v-if="confirmState.opts.context" class="ui-confirm-ctx sm"><UiIcon name="info" :size="14" /><span>{{ confirmState.opts.context }}</span></div>
      <UiField v-if="confirmState.opts.input" :label="confirmState.opts.input.label"><UiInput v-model="confirmState.value" :placeholder="confirmState.opts.input.placeholder" @keydown.enter="ok" /></UiField>
      <UiField v-if="confirmState.opts.typeToConfirm" :label="$t('اكتب «{0}» للتأكيد', [confirmState.opts.typeToConfirm])"><UiInput v-model="typed" mono /></UiField>
    </div>
    <template #footer>
      <UiButton :variant="confirmState.opts.danger ? 'danger' : 'primary'" :disabled="!!confirmState.opts.typeToConfirm && typed !== confirmState.opts.typeToConfirm" @click="ok">{{ confirmState.opts.confirmLabel || $t('تأكيد') }}</UiButton>
      <UiButton variant="ghost" @click="settleConfirm(false)">{{ confirmState.opts.cancelLabel || $t('إلغاء') }}</UiButton>
    </template>
  </UiModal>
  <Transition name="ui-fade"><div v-if="!net.online" class="ui-netbar" role="alert"><UiIcon name="alert" :size="16" /> {{ $t('لا يوجد اتصال بالإنترنت. سنعيد المحاولة تلقائياً عند عودة الاتصال.') }}</div></Transition>
</template>
<script setup lang="ts">
import { ref, watch } from 'vue';
import { toasts, confirmState, settleConfirm, net } from './feedback';
import UiIcon from './UiIcon.vue';
import UiModal from './UiModal.vue';
import UiButton from './UiButton.vue';
import UiField from './UiField.vue';
import UiInput from './UiInput.vue';
const typed = ref('');
watch(() => confirmState.open, () => (typed.value = ''));
function ok() { settleConfirm(true); }
</script>
<style>
.ui-toasts{position:fixed;bottom:20px;inset-inline-end:20px;display:flex;flex-direction:column;gap:8px;z-index:var(--z-toast);max-width:min(420px,calc(100vw - 40px))}
.ui-toast{display:flex;align-items:center;gap:10px;padding:12px 16px;background:var(--ink);color:var(--on-ink);font-size:var(--fs-sm);box-shadow:var(--shadow-pop);border-radius:var(--r-2)}
.ui-toast svg{flex:none}
.ui-toast.success svg{color:var(--ok)} .ui-toast.error svg{color:var(--bad)} .ui-toast.info svg{color:var(--accent)}
:root[data-theme="dark"] .ui-toast.success svg,:root[data-theme="dark"] .ui-toast.error svg,:root[data-theme="dark"] .ui-toast.info svg{filter:brightness(.7)}
.ui-toast-enter-active,.ui-toast-leave-active{transition:opacity var(--t-base) var(--ease),transform var(--t-base) var(--ease)}
.ui-toast-enter-from,.ui-toast-leave-to{opacity:0;transform:translateY(8px)}
.ui-confirm-ctx{display:flex;gap:8px;align-items:flex-start;padding:10px 12px;background:var(--tile-2);border-radius:var(--r-2);color:var(--ink)}
.ui-confirm-ctx svg{margin-top:3px;flex:none;color:var(--ink-3)}
.ui-netbar{position:fixed;top:0;left:0;right:0;z-index:var(--z-toast);display:flex;align-items:center;justify-content:center;gap:8px;padding:8px 16px;background:var(--warn);color:#111;font-size:var(--fs-sm);font-weight:500}
@media (max-width:640px){.ui-toasts{inset-inline:12px;bottom:16px;max-width:none}}
</style>
