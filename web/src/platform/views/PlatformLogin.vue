<template>
  <div class="auth">
    <section class="auth-card settle">
      <header class="auth-head">
        <BrandMark :size="52" />
        <div><h1 class="ltr" style="text-align:start">{{ brand.name }}</h1><p class="sm t-2">{{ $t('لوحة المنصة لفريق UPLINKO: إنشاء المتاجر ومتابعتها.') }}</p></div>
      </header>
      <UiAlert v-if="route.query.expired" tone="warning">{{ $t('انتهت الجلسة، سجّل الدخول مرة أخرى.') }}</UiAlert>
      <form v-if="!supportMode" class="stack" @submit.prevent="submit" novalidate>
        <UiField :label="$t('البريد الإلكتروني')" v-slot="f"><UiInput :id="f.id" v-model="email" type="email" icon="user" mono autocomplete="username" /></UiField>
        <UiField v-if="!needCode" :label="$t('كلمة المرور')" v-slot="f"><UiInput :id="f.id" v-model="password" type="password" icon="lock" autocomplete="current-password" @enter="submit" /></UiField>
        <UiField v-else :label="$t('كود التحقق')" :hint="$t('الـ 6 أرقام اللي ظاهرين في تطبيق التحقق على موبايلك — أو كود طوارئ.')" v-slot="f">
          <UiInput :id="f.id" v-model="otp" mono dir="ltr" inputmode="numeric" autocomplete="one-time-code" placeholder="123456" @enter="submit" />
        </UiField>
        <UiAlert v-if="error" tone="danger">{{ error }}</UiAlert>
        <UiButton type="submit" variant="primary" block :loading="busy" :disabled="!email || !password || (needCode && otp.trim().length < 6)">{{ needCode ? $t('تأكيد') : $t('دخول') }}</UiButton>
        <a v-if="needCode" href="#" class="caption" @click.prevent="needCode = false; otp = ''; password = ''">{{ $t('رجوع') }}</a>
      </form>
      <form v-else class="stack" @submit.prevent="enterWithCode" novalidate>
        <UiField :label="$t('كود الدعم')" :hint="$t('الكود اللي صاحب النسخة فتحه لك. بيشتغل مرة واحدة وبينتهي لوحده.')" v-slot="f">
          <UiInput :id="f.id" v-model="code" mono dir="ltr" placeholder="ABCD-EFGH-JKLM-NPQR" @enter="enterWithCode" />
        </UiField>
        <UiAlert v-if="error" tone="danger">{{ error }}</UiAlert>
        <UiButton type="submit" variant="primary" block :loading="busy" :disabled="code.trim().length < 8">{{ $t('دخول بالكود') }}</UiButton>
      </form>
      <footer class="auth-foot caption t-3">
        <a href="#" @click.prevent="supportMode = !supportMode; error = ''">{{ supportMode ? $t('دخول عادي') : $t('عندك كود دعم؟') }}</a>
        <a href="/login">{{ $t('صفحة دخول المتجر') }}</a>
      </footer>
    </section>
  </div>
</template>
<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { UiField, UiInput, UiButton, UiAlert } from '../../ui';
import BrandMark from '../../shell/BrandMark.vue';
import { brand } from '../../brand';
import { api, errText } from '../../api';
import { loadPlatformMe } from '../session';
import { applyTheme } from '../../theme';
const route = useRoute(); const router = useRouter();
const email = ref(''); const password = ref(''); const error = ref(''); const busy = ref(false);
const supportMode = ref(false); const code = ref('');
/** two-step: the password is checked first; when the account has two-step on, the same form asks for the code */
const needCode = ref(false); const otp = ref('');
async function submit() {
  error.value = ''; busy.value = true;
  try {
    const r = await api.post('/api/v1/platform/auth/login', { email: email.value, password: password.value, code: needCode.value ? otp.value.trim() : undefined });
    if (r.two_step) { needCode.value = true; return; }
    await loadPlatformMe(); router.replace((route.query.next as string) || '/platform');
  } catch (e) { error.value = errText(e); if (needCode.value) otp.value = ''; else password.value = ''; } finally { busy.value = false; }
}
async function enterWithCode() {
  error.value = ''; busy.value = true;
  try { await api.post('/api/v1/platform/auth/support', { code: code.value.trim() }); await loadPlatformMe(); router.replace('/platform'); }
  catch (e) { error.value = errText(e); code.value = ''; } finally { busy.value = false; }
}
onMounted(() => applyTheme({ look: 'wardiya', mode: 'dark', brand: '#3D8BFF' }, false));
</script>
