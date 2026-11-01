<template>
  <UiModal :open="adminLock.open" :title="$t('الإدارة مقفولة')" size="sm" @close="cancelAdminPassword">
    <form class="stack" style="gap:12px" @submit.prevent="submitAdminPassword(pw)">
      <p class="sm t-2">{{ $t('القسم ده للمالك بس. اكتب كلمة سر المالك عشان يفتح ربع ساعة.') }}</p>
      <UiField :label="$t('كلمة سر المالك')" :error="adminLock.error" v-slot="x">
        <UiInput :id="x.id" ref="box" v-model="pw" type="password" autocomplete="current-password" :invalid="!!adminLock.error" :describedby="x.describedby" @enter="submitAdminPassword(pw)" />
      </UiField>
      <button type="submit" class="sr-only" tabindex="-1">{{ $t('افتح') }}</button>
    </form>
    <template #footer>
      <UiButton variant="primary" icon="check" :loading="adminLock.busy" @click="submitAdminPassword(pw)">{{ $t('افتح') }}</UiButton>
      <UiButton variant="ghost" @click="cancelAdminPassword">{{ $t('إلغاء') }}</UiButton>
    </template>
  </UiModal>
</template>
<script setup lang="ts">
import { nextTick, ref, watch } from 'vue';
import { UiButton, UiField, UiInput, UiModal } from '../../ui';
import { adminLock, cancelAdminPassword, submitAdminPassword } from '../adminLock';

/** The owner's password, asked in front of the administration section (adminLock.ts). It never stays in memory after the box closes. */
const pw = ref('');
const box = ref<any>(null);
watch(() => adminLock.open, async (o) => { pw.value = ''; if (o) { await nextTick(); box.value?.$el?.querySelector('input')?.focus(); } });
</script>
