<template>
  <div class="auth">
    <section class="auth-card settle te">
      <header class="auth-head">
        <BrandMark :size="52" />
        <div>
          <h1>{{ $t('التجربة المجانية خلصت') }}</h1>
          <p class="sm t-2">{{ me?.tenant.name }}</p>
        </div>
      </header>
      <p class="te-lead">{{ $t('النظام اتقفل لحد ما تشترك. كل بياناتك محفوظة زي ما هي — الأصناف والعملاء والفواتير — وأول ما تشترك بيرجع يشتغل على طول.') }}</p>
      <a v-if="me?.trial?.subscribe_url" class="ui-btn primary block te-cta" :href="me.trial.subscribe_url" target="_blank" rel="noopener">
        <UiIcon name="whatsapp" :size="18" /><span class="ui-btn-label">{{ $t('اشترك على واتساب') }}</span>
      </a>
      <p v-else class="sm t-2" style="margin:0">{{ $t('كلّم UPLINKO عشان تشترك.') }}</p>
      <UiButton variant="outline" icon="refresh" block :loading="busy" @click="recheck">{{ $t('اشتركت؟ اتحقق تاني') }}</UiButton>
      <p v-if="note" class="caption t-2" style="margin:0" role="status">{{ note }}</p>
      <footer class="auth-foot caption t-3">
        <span class="brand-line"><BrandMark :size="18" /><span class="ltr">{{ brand.name }}</span></span>
        <button type="button" class="link-btn" @click="out">{{ $t('خروج') }}</button>
      </footer>
    </section>
  </div>
</template>
<script setup lang="ts">
import { ref } from 'vue';
import { useRouter } from 'vue-router';
import { UiButton, UiIcon, toast } from '../../ui';
import { api, errText } from '../../api';
import { me } from '../session';
import { t } from '../../i18n';
import BrandMark from '../../shell/BrandMark.vue';
import { brand } from '../../brand';

/** A free trial that ran out: nothing of the app, only why, the data is safe, and the way back. */
const router = useRouter();
const busy = ref(false); const note = ref('');
async function recheck() {
  busy.value = true; note.value = '';
  try {
    const r = await api.post('/api/v1/me/trial/recheck', {});
    if (r.trial && !r.trial.locked) { toast.success(t('الاشتراك اتفعّل — أهلًا بيك تاني')); me.value = { ...me.value, trial: r.trial }; location.replace('/'); }
    else note.value = t('لسه ماتفعّلش. لو لسه دافع، استنى دقايق وجرّب تاني.');
  } catch (e) { note.value = errText(e); } finally { busy.value = false; }
}
async function out() { try { await api.post('/api/v1/auth/logout', {}); } catch { /* the cookie goes either way */ } me.value = null; router.replace('/login'); }
</script>
<style>
.te{gap:16px}
.te-lead{margin:0;font-size:var(--fs-body);line-height:1.8;color:var(--ink-2)}
.te-cta{display:inline-flex;align-items:center;justify-content:center;gap:8px;text-decoration:none}
</style>
