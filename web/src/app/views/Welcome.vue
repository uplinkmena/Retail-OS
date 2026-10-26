<template>
  <div class="auth">
    <section class="auth-card settle">
      <header class="auth-head">
        <BrandMark :size="52" />
        <div>
          <h1>{{ w ? $t('أهلًا {0}', [first(w.name)]) : $t('أهلًا بيك') }}</h1>
          <p v-if="!error" class="sm t-2">{{ w ? $t('«{0}» جاهز. اختار كلمة السر وادخل على طول.', [w.business]) : $t('بنجهّز صفحتك…') }}</p>
        </div>
      </header>
      <UiSkeleton v-if="!w && !error" :lines="4" />
      <UiAlert v-else-if="error" tone="danger" :title="error">
        <RouterLink class="link-btn" to="/login">{{ $t('صفحة الدخول') }}</RouterLink>
      </UiAlert>
      <form v-else class="stack" novalidate @submit.prevent="submit">
        <dl class="wl-facts">
          <div><dt>{{ $t('كود المحل') }}</dt><dd dir="ltr">{{ w.store }}</dd></div>
          <div><dt>{{ $t('اسم المستخدم') }}</dt><dd dir="ltr">{{ w.username }}</dd></div>
        </dl>
        <p class="caption t-3" style="margin:0">{{ $t('احفظهم — هتدخل بيهم بعد كده.') }}</p>
        <UiField :label="$t('كلمة السر')" :hint="$t('8 حروف أو أرقام على الأقل')" v-slot="f">
          <UiInput :id="f.id" v-model="pw" type="password" icon="lock" autocomplete="new-password" required />
        </UiField>
        <UiField :label="$t('اكتبها تاني')" :error="pw2 && pw2 !== pw ? $t('مش زي اللي فوق') : ''" v-slot="f">
          <UiInput :id="f.id" v-model="pw2" type="password" icon="lock" autocomplete="new-password" required :invalid="f.invalid" @enter="submit" />
        </UiField>
        <UiAlert v-if="sendError" tone="danger">{{ sendError }}</UiAlert>
        <UiButton type="submit" variant="primary" block :loading="busy" :disabled="pw.length < 8 || pw !== pw2">{{ $t('احفظ وادخل') }}</UiButton>
        <p class="caption t-3" style="margin:0">{{ $t('اللينك ده بيشتغل مرة واحدة بس.') }}</p>
      </form>
    </section>
  </div>
</template>
<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { UiAlert, UiButton, UiField, UiInput, UiSkeleton } from '../../ui';
import { api, errText } from '../../api';
import { loadMe } from '../session';
import BrandMark from '../../shell/BrandMark.vue';

/** A trial owner's first step: the link from WhatsApp sets their password once and signs them straight in. */
const route = useRoute(); const router = useRouter();
const token = String(route.query.t || '');
const w = ref<any>(null); const error = ref(''); const pw = ref(''); const pw2 = ref(''); const busy = ref(false); const sendError = ref('');
const first = (n: string) => String(n || '').trim().split(/\s+/)[0] || '';
async function submit() {
  if (pw.value.length < 8 || pw.value !== pw2.value) return;
  busy.value = true; sendError.value = '';
  try {
    const r = await api.post('/api/v1/auth/welcome', { t: token, password: pw.value });
    try { localStorage.setItem('ros.store', r.store); } catch { /* a convenience */ }
    await loadMe(); router.replace('/');
  } catch (e) { sendError.value = errText(e); } finally { busy.value = false; }
}
onMounted(async () => {
  if (!token) { error.value = 'اللينك ناقص — افتحه من رسالة الواتساب زي ما هو'; return; }
  try { w.value = await api.get(`/api/v1/auth/welcome?t=${encodeURIComponent(token)}`); }
  catch (e) { error.value = errText(e); }
});
</script>
<style>
.wl-facts{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin:0;padding:12px 14px;border-radius:var(--r-2);background:var(--tile-2)}
.wl-facts dt{font-size:12px;color:var(--ink-3)}
.wl-facts dd{margin:2px 0 0;font-weight:700;font-size:var(--fs-body);text-align:start}
</style>
