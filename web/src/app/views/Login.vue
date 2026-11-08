<template>
  <div class="auth" :class="{ 'with-art': decorOn }">
    <!-- «شكل نشاطك»: the trade's picture beside the card -->
    <aside v-if="decorOn" class="auth-art" :class="{ 'auth-photo': !!pic }" aria-hidden="true">
      <img v-if="pic" class="auth-photo-img" :src="pic.src" :style="{ objectPosition: pic.pos }" alt="" decoding="async" fetchpriority="high" />
      <DecorArt v-else :decor="theme.decor" />
      <p class="auth-art-name">{{ greeting }}</p>
      <p class="auth-art-line">{{ locale === 'en' ? DECORS[theme.decor].en : DECORS[theme.decor].ar }}</p>
    </aside>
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
        <!-- the Windows program: the owner's password comes back with the PC's own activation code -->
        <div v-if="single" class="auth-forgot"><button type="button" class="link-btn" @click="openReset">{{ $t('نسيت كلمة السر؟') }}</button></div>
      </form>

      <UiModal :open="reset.open" :title="$t('رجّع كلمة سر المالك')" @close="reset.open = false">
        <form v-if="reset.step === 'code'" id="reset-code" class="stack" novalidate @submit.prevent="verifyCode">
          <p class="sm t-2" style="margin:0">{{ $t('اكتب كود التفعيل اللي البرنامج اتفعّل بيه على الجهاز ده. ده الكود اللي UPLINKO بعتهولك أول مرة، نص الترخيص أو كود «بدون إنترنت».') }}</p>
          <UiField :label="$t('كود التفعيل')" :error="reset.error" v-slot="f">
            <UiTextarea :id="f.id" v-model="reset.code" :rows="4" mono autocomplete="off" />
          </UiField>
        </form>
        <form v-else-if="reset.step === 'password'" id="reset-pass" class="stack" novalidate @submit.prevent="setPassword">
          <UiAlert tone="success" :title="$t('الكود مظبوط')">{{ reset.customer ? $t('ترخيص {0}.', [reset.customer]) : reset.shop }} {{ $t('اختار كلمة سر جديدة. عندك {0} دقايق.', [reset.minutes]) }}</UiAlert>
          <UiField v-if="reset.users.length > 1" :label="$t('الحساب')">
            <div class="stack" style="gap:6px">
              <label v-for="u in reset.users" :key="u.id" class="auth-pick"><input v-model="reset.user_id" type="radio" name="reset-user" :value="u.id" /> <span>{{ u.name }} <span class="mono t-2">{{ u.username }}</span></span></label>
            </div>
          </UiField>
          <p v-else class="sm" style="margin:0">{{ $t('الحساب') }}: <b>{{ reset.users[0]?.name }}</b> <span class="mono t-2">{{ reset.users[0]?.username }}</span></p>
          <UiField :label="$t('كلمة السر الجديدة')" :hint="$t('8 حروف أو أرقام على الأقل')" v-slot="f">
            <UiInput :id="f.id" v-model="reset.password" type="password" icon="lock" autocomplete="new-password" />
          </UiField>
          <UiField :label="$t('اكتبها تاني')" :error="reset.password2 && reset.password2 !== reset.password ? $t('مش زي بعض') : ''" v-slot="f">
            <UiInput :id="f.id" v-model="reset.password2" type="password" icon="lock" autocomplete="new-password" @enter="setPassword" />
          </UiField>
          <UiAlert v-if="reset.error" tone="danger">{{ reset.error }}</UiAlert>
        </form>
        <template #footer>
          <UiButton v-if="reset.step === 'code'" variant="primary" type="submit" form="reset-code" :loading="reset.busy" :disabled="reset.code.trim().length < 8">{{ $t('تأكيد') }}</UiButton>
          <UiButton v-else variant="primary" type="submit" form="reset-pass" :loading="reset.busy" :disabled="!reset.user_id || reset.password.length < 8 || reset.password !== reset.password2">{{ $t('غيّر كلمة السر') }}</UiButton>
          <UiButton variant="ghost" @click="reset.open = false">{{ $t('إلغاء') }}</UiButton>
        </template>
      </UiModal>
      <footer class="auth-foot caption t-3"><span class="brand-line"><BrandMark :size="18" /><span class="ltr">{{ brand.name }}</span></span><button type="button" class="link-btn" @click="switchLocale(locale === 'ar' ? 'en' : 'ar')">{{ locale === 'ar' ? 'English' : 'العربية' }}</button><a v-if="!single" href="/platform/login">{{ $t('دخول فريق UPLINKO') }}</a></footer>
    </section>
  </div>
</template>
<script setup lang="ts">
import { reactive, ref, computed, onMounted } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { UiField, UiInput, UiTextarea, UiButton, UiAlert, UiModal, toast } from '../../ui';
import { api, errText } from '../../api';
import { loadMe, me } from '../session';
import { applyTheme, theme } from '../../theme';
import DecorArt from '../../ui/decor/DecorArt.vue';
import { DECORS } from '../../ui/decor/decors';
import { heroPicture, setHero } from '../../ui/decor/hero';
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
const decorOn = computed(() => theme.look === 'nashat');
// the login shows the store's own choice: a tall photograph suits the side best, the chosen one otherwise
const pic = computed(() => (decorOn.value ? heroPicture(theme.decor, 'login') : null));
const greeting = computed(() => { const h = new Date().getHours(); return h < 12 ? t('صباح الخير') : t('مساء الخير'); });
function lookup() {
  clearTimeout(timer); storeError.value = '';
  const s = form.store.trim();
  if (s.length < 3) { store.value = null; return; }
  timer = setTimeout(async () => {
    try { store.value = await api.get(`/api/v1/public/store/${encodeURIComponent(s)}`); applyTheme({ look: store.value.look, mode: store.value.mode, brand: store.value.brand, decor: store.value.decor }, false); setHero(store.value); }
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
/** «نسيت كلمة السر؟»: the activation code first, then the new password; the server keeps the two steps apart with a short ticket. */
const reset = reactive({ open: false, step: 'code' as 'code' | 'password', code: '', error: '', busy: false, ticket: '', shop: '', customer: '' as string | null, users: [] as any[], user_id: '', password: '', password2: '', minutes: 10 });
function openReset() { Object.assign(reset, { open: true, step: 'code', code: '', error: '', ticket: '', users: [], user_id: '', password: '', password2: '' }); }
async function verifyCode() {
  reset.error = ''; reset.busy = true;
  try {
    const r = await api.post('/api/v1/auth/reset/verify', { code: reset.code.trim() });
    Object.assign(reset, { step: 'password', ticket: r.ticket, shop: r.shop, customer: r.customer, users: r.users, user_id: r.users[0]?.id || '', minutes: r.minutes || 10 });
  } catch (e) { reset.error = errText(e); } finally { reset.busy = false; }
}
async function setPassword() {
  if (reset.password.length < 8 || reset.password !== reset.password2) return;
  reset.error = ''; reset.busy = true;
  try {
    const r = await api.post('/api/v1/auth/reset/password', { ticket: reset.ticket, user_id: reset.user_id, password: reset.password });
    reset.open = false;
    form.username = r.username; form.password = ''; error.value = '';
    toast.success(t('اتغيّرت. ادخل بكلمة السر الجديدة.'));
  } catch (e: any) {
    reset.error = errText(e);
    if (e?.status === 410) { reset.step = 'code'; reset.code = ''; }
  } finally { reset.busy = false; }
}
onMounted(async () => {
  try { const s = await api.get('/api/v1/setup'); if (s?.store) { form.store = s.store; single.value = true; } } catch { /* a server copy has no single shop */ }
  if (form.store) lookup();
});
</script>
<style>
.auth-forgot{display:flex;justify-content:center}
.auth-forgot .link-btn{min-height:44px;padding-inline:8px}
.auth-pick{display:flex;align-items:center;gap:10px;min-height:44px;padding:6px 10px;border:1px solid var(--line);border-radius:var(--r-2);cursor:pointer}
.auth-pick input{width:18px;height:18px}
</style>
