<template>
  <div class="auth">
    <section class="auth-card settle">
      <header class="auth-head">
        <img v-if="store?.logo_url" :src="store.logo_url" alt="" class="auth-logo" />
        <span v-else-if="store" class="auth-mono" aria-hidden="true">{{ store.name.charAt(0) }}</span>
        <BrandMark v-else :size="52" />
        <div>
          <h1>{{ store?.name || $t('تسجيل دخول الموظفين') }}</h1>
          <p class="sm t-2">{{ store ? $t('أهلًا بيك، سجّل دخولك عشان تبدأ الوردية.') : $t('اكتب كود المكان واسم المستخدم وكلمة المرور.') }}</p>
        </div>
      </header>
      <UiAlert v-if="route.query.expired" tone="warning">{{ $t('انتهت الجلسة، سجّل الدخول مرة أخرى.') }}</UiAlert>
      <form class="stack" @submit.prevent="submit" novalidate>
        <UiField v-if="!single" :label="$t('كود المكان')" :hint="storeHint" :error="storeError" v-slot="f">
          <UiInput :id="f.id" v-model="form.store" icon="store" mono autocomplete="organization" :placeholder="$t('مثال: yasmin-market')" @update:model-value="lookup" :describedby="f.describedby" :invalid="f.invalid" />
        </UiField>
        <UiField :label="$t('اسم المستخدم')" v-slot="f">
          <UiInput :id="f.id" v-model="form.username" icon="user" mono autocomplete="username" required />
        </UiField>
        <UiField :label="$t('كلمة المرور')" v-slot="f">
          <UiInput :id="f.id" v-model="form.password" type="password" icon="lock" autocomplete="current-password" required @enter="submit" />
        </UiField>
        <UiAlert v-if="error" tone="danger">{{ error }}</UiAlert>
        <UiButton type="submit" variant="primary" block :loading="busy" :disabled="!form.store || !form.username || !form.password">{{ $t('دخول') }}</UiButton>
      </form>
      <footer class="auth-foot caption t-3"><span class="brand-line"><BrandMark :size="18" /><span class="ltr">{{ brand.name }}</span></span><button type="button" class="link-btn" @click="switchLocale(locale === 'ar' ? 'en' : 'ar')">{{ locale === 'ar' ? 'English' : 'العربية' }}</button><a v-if="!single" href="/platform/login">{{ $t('دخول فريق UPLINKO') }}</a></footer>
    </section>
  </div>
</template>
<script setup lang="ts">
import { reactive, ref, computed, onMounted } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { UiField, UiInput, UiButton, UiAlert } from '../../ui';
import { api, errText } from '../../api';
import { loadMe, me } from '../session';
import { applyTheme } from '../../theme';
import BrandMark from '../../shell/BrandMark.vue';
import { brand } from '../../brand';
import { t, locale, switchLocale } from '../../i18n';

const route = useRoute(); const router = useRouter();
const form = reactive({ store: (route.query.store as string) || localStorage.getItem('ros.store') || '', username: '', password: '' });
const store = ref<any>(null); const storeError = ref(''); const error = ref(''); const busy = ref(false);
/** The Windows program has one shop on the PC: its link is filled in and the field is not shown. */
const single = ref(false);
const storeHint = computed(() => (store.value ? t('«{0}»', [store.value.name]) : t('الكود اللي وصلك من UPLINKO أو من صاحب المكان')));
let timer: any;
function lookup() {
  clearTimeout(timer); storeError.value = '';
  const s = form.store.trim();
  if (s.length < 3) { store.value = null; return; }
  timer = setTimeout(async () => {
    try { store.value = await api.get(`/api/v1/public/store/${encodeURIComponent(s)}`); applyTheme({ look: store.value.look, mode: store.value.mode, brand: store.value.brand }, false); }
    catch (e: any) { store.value = null; if (e.status === 404) storeError.value = t('مفيش مكان بالكود ده'); }
  }, 350);
}
async function submit() {
  error.value = ''; busy.value = true;
  try {
    const r = await api.post('/api/v1/auth/login', { store: form.store.trim(), username: form.username.trim(), password: form.password });
    localStorage.setItem('ros.store', form.store.trim());
    me.value = null; await loadMe();
    if (r.must_change_password) return router.replace({ path: '/account', query: { force: '1' } });
    router.replace((route.query.next as string) || '/');
  } catch (e) { error.value = errText(e); form.password = ''; }
  finally { busy.value = false; }
}
onMounted(async () => {
  try { const s = await api.get('/api/v1/setup'); if (s?.store) { form.store = s.store; single.value = true; } } catch { /* a server copy has no single shop */ }
  if (form.store) lookup();
});
</script>
