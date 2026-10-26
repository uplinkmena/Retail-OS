<template>
  <div class="stack lg" style="align-items:center;text-align:center;padding:48px 0">
    <template v-if="!error">
      <UiSkeleton :lines="3" style="width:100%" />
      <p class="t-2">{{ $t('بنجهّز سلتك…') }}</p>
    </template>
    <template v-else>
      <UiAlert tone="danger" :title="$t('اللينك مش شغّال')">{{ error }}</UiAlert>
      <UiButton variant="primary" :to="`/s/${slug}`">{{ $t('اتفرج على {place}') }}</UiButton>
    </template>
  </div>
</template>
<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { UiAlert, UiButton, UiSkeleton } from '../../ui';
import { api, errText } from '../../api';
import { add, clearCart, shopper, slug } from '../store';

/**
 * The link a chat basket came with. Opening it signs the customer in as the number the message came from
 * and puts the basket in the cart; from there it is the shop's own checkout — pickup or delivery, the
 * address, the price the server works out.
 */
const route = useRoute(); const router = useRouter();
const error = ref('');
onMounted(async () => {
  try {
    const r = await api.post(`/api/v1/shop/${encodeURIComponent(slug.value)}/chat/${encodeURIComponent(String(route.params.token))}`, {});
    shopper.value = r.customer;
    clearCart();
    for (const l of r.lines) add(l, Number(l.qty));
    try { localStorage.setItem(`ros.shop.chat.${slug.value}`, r.chat_id); } catch { /* the order still goes through, just not tied to the chat */ }
    router.replace(`/s/${slug.value}/cart`);
  } catch (e) { error.value = errText(e); }
});
</script>
