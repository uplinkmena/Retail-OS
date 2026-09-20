<template>
  <div class="stack lg">
    <h1 class="sh-h1">{{ $t('دخول') }}</h1>
    <p class="sm t-2">{{ $t('هنبعتلك كود على واتساب من رقم {0} نفسه. مفيش كلمة مرور.', [shop?.name]) }}</p>

    <template v-if="!pendingId">
      <UiField :label="$t('رقم الموبايل')" required v-slot="x">
        <UiInput :id="x.id" v-model="phone" mono inputmode="tel" placeholder="01012345678" autocomplete="tel" @enter="start" />
      </UiField>
      <UiField :label="$t('اسمك')" :hint="$t('عشان المحل يعرف يناديك بيه.')" v-slot="x">
        <UiInput :id="x.id" v-model="name" autocomplete="name" @enter="start" />
      </UiField>
      <UiAlert v-if="err" tone="danger">{{ err }}</UiAlert>
      <UiButton variant="primary" block data-shop-send :loading="busy" :disabled="phone.trim().length < 8" @click="start">{{ $t('ابعتلي الكود') }}</UiButton>
    </template>

    <template v-else>
      <UiAlert tone="success">{{ $t('بعتنا الكود على {0} — شوف الواتساب.', [sentTo]) }}</UiAlert>
      <UiField :label="$t('الكود')" required v-slot="x">
        <UiInput :id="x.id" v-model="code" mono inputmode="numeric" placeholder="000000" autocomplete="one-time-code" @enter="verify" />
      </UiField>
      <UiAlert v-if="err" tone="danger">{{ err }}</UiAlert>
      <UiButton variant="primary" block data-shop-verify :loading="busy" :disabled="code.trim().length < 3" @click="verify">{{ $t('دخول') }}</UiButton>
      <UiButton variant="ghost" block @click="reset">{{ $t('غيّر الرقم') }}</UiButton>
    </template>
  </div>
</template>
<script setup lang="ts">
import { ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { UiAlert, UiButton, UiField, UiInput } from '../../ui';
import { api, errText } from '../../api';
import { loadShopper, shop, slug } from '../store';
import { t } from '../../i18n';

const route = useRoute(); const router = useRouter();
const phone = ref(''); const name = ref(''); const code = ref('');
const pendingId = ref(''); const sentTo = ref(''); const busy = ref(false); const err = ref('');

async function start() {
  busy.value = true; err.value = '';
  try {
    const r = await api.post(`/api/v1/shop/${slug.value}/login/start`, { phone: phone.value.trim(), name: name.value.trim() || undefined });
    pendingId.value = r.pending_id; sentTo.value = r.phone;
  } catch (e) { err.value = errText(e); } finally { busy.value = false; }
}
async function verify() {
  busy.value = true; err.value = '';
  try {
    await api.post(`/api/v1/shop/${slug.value}/login/verify`, { pending_id: pendingId.value, code: code.value.trim(), name: name.value.trim() || undefined });
    await loadShopper();
    router.replace(String(route.query.next || `/s/${slug.value}`));
  } catch (e) { err.value = errText(e); } finally { busy.value = false; }
}
function reset() { pendingId.value = ''; code.value = ''; err.value = ''; }
</script>
