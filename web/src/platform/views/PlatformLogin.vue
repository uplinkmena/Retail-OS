<template>
  <div class="auth">
    <section class="auth-card settle">
      <header class="auth-head">
        <span class="auth-mono" aria-hidden="true"><UiIcon name="cart" :size="24" /></span>
        <div><h1 class="ltr" style="text-align:start">UPLINK Retail OS</h1><p class="sm t-2">{{ $t('لوحة المنصة لفريق UPLINK: إنشاء المتاجر ومتابعتها.') }}</p></div>
      </header>
      <UiAlert v-if="route.query.expired" tone="warning">{{ $t('انتهت الجلسة، سجّل الدخول مرة أخرى.') }}</UiAlert>
      <form class="stack" @submit.prevent="submit" novalidate>
        <UiField :label="$t('البريد الإلكتروني')" v-slot="f"><UiInput :id="f.id" v-model="email" type="email" icon="user" mono autocomplete="username" /></UiField>
        <UiField :label="$t('كلمة المرور')" v-slot="f"><UiInput :id="f.id" v-model="password" type="password" icon="lock" autocomplete="current-password" @enter="submit" /></UiField>
        <UiAlert v-if="error" tone="danger">{{ error }}</UiAlert>
        <UiButton type="submit" variant="primary" block :loading="busy" :disabled="!email || !password">{{ $t('دخول') }}</UiButton>
      </form>
      <footer class="auth-foot caption t-3"><span>{{ $t('دخول الموظفين من هنا') }}</span><a href="/login">{{ $t('صفحة دخول المتجر') }}</a></footer>
    </section>
  </div>
</template>
<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { UiField, UiInput, UiButton, UiAlert, UiIcon } from '../../ui';
import { api, errText } from '../../api';
import { loadPlatformMe } from '../session';
import { applyTheme } from '../../theme';
const route = useRoute(); const router = useRouter();
const email = ref(''); const password = ref(''); const error = ref(''); const busy = ref(false);
async function submit() {
  error.value = ''; busy.value = true;
  try { await api.post('/api/v1/platform/auth/login', { email: email.value, password: password.value }); await loadPlatformMe(); router.replace((route.query.next as string) || '/platform'); }
  catch (e) { error.value = errText(e); password.value = ''; } finally { busy.value = false; }
}
onMounted(() => applyTheme({ look: 'wardiya', mode: 'dark', brand: '#3D8BFF' }, false));
</script>
