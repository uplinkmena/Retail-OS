<template>
  <div class="stack lg">
    <div class="row between">
      <h1 class="sh-h1">{{ $t('طلباتي') }}</h1>
      <UiButton size="sm" variant="ghost" :loading="busy" @click="signOut">{{ $t('خروج') }}</UiButton>
    </div>

    <UiSkeleton v-if="loading" :lines="6" />
    <UiEmpty v-else-if="!items.length" icon="receipt" :title="$t('لسه مفيش طلبات')" :text="$t('أول ما تطلب، هتتابعه من هنا.')">
      <UiButton variant="primary" :to="`/s/${slug}`">{{ $t('ابدأ التسوق') }}</UiButton>
    </UiEmpty>
    <router-link v-for="o in items" :key="o.id" :to="`/s/${slug}/orders/${o.id}`" class="sh-card sh-order">
      <div class="grow stack" style="gap:4px;min-width:0">
        <div class="row">
          <strong class="mono ltr">{{ o.code }}</strong>
          <UiBadge :tone="TONE[o.status] || 'neutral'" dot>{{ STATUS[o.status] || o.status }}</UiBadge>
        </div>
        <span class="caption t-3">{{ o.type === 'delivery' ? $t('توصيل') : $t('استلام') }} · {{ fmtRel(o.created_at) }} · {{ $t('{0} صنف', [o.lines_count]) }}</span>
      </div>
      <strong class="num">{{ fmtMoney(o.total, currency) }}</strong>
    </router-link>
  </div>
</template>
<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRouter } from 'vue-router';
import { UiBadge, UiButton, UiEmpty, UiSkeleton, fmtMoney, fmtRel, toast } from '../../ui';
import { api, errText } from '../../api';
import { shop, signedOut, slug } from '../store';
import { STATUS, TONE } from '../status';
import { t } from '../../i18n';

const router = useRouter();
const items = ref<any[]>([]); const loading = ref(true); const busy = ref(false);
const currency = computed(() => shop.value?.currency || 'EGP');

async function load() {
  loading.value = true;
  try { items.value = (await api.get(`/api/v1/shop/${slug.value}/orders?limit=30`)).items; }
  catch (e) { toast.error(errText(e)); } finally { loading.value = false; }
}
async function signOut() {
  busy.value = true;
  try { await api.post(`/api/v1/shop/${slug.value}/logout`); signedOut(); router.replace(`/s/${slug.value}`); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
load();
</script>
<style>
.sh-order{align-items:center;color:var(--ink);text-decoration:none}
.sh-order:hover{border-color:var(--brand)}
</style>
