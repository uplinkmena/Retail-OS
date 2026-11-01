<template>
  <template v-if="route.meta.public || route.meta.bare"><router-view /></template>
  <ShopShell v-else-if="route.meta.shop"><router-view v-slot="{ Component }"><Transition name="page" mode="out-in"><component :is="Component" :key="route.path" /></Transition></router-view></ShopShell>
  <PlatformShell v-else-if="route.meta.platform"><router-view v-slot="{ Component }"><Transition name="page" mode="out-in"><component :is="Component" :key="route.path" /></Transition></router-view></PlatformShell>
  <TrialEnded v-else-if="me?.trial?.locked" />
  <AppShell v-else><router-view v-slot="{ Component }"><Transition name="page" mode="out-in"><component :is="Component" :key="route.path" /></Transition></router-view></AppShell>
  <UiFeedbackHost />
  <AdminLockModal />
  <UpdatingOverlay />
</template>
<script setup lang="ts">
import { useRoute } from 'vue-router';
import AppShell from '../shell/AppShell.vue';
import TrialEnded from './views/TrialEnded.vue';
import { me } from './session';
import PlatformShell from '../shell/PlatformShell.vue';
import ShopShell from '../shop/ShopShell.vue';
import { UiFeedbackHost } from '../ui';
import AdminLockModal from './components/AdminLockModal.vue';
import UpdatingOverlay from './components/UpdatingOverlay.vue';
import { watchVersion } from './updating';
import { watch } from 'vue';
const route = useRoute();
// the Windows program may update itself at night or when the PC starts, with this window open
watch(() => me.value?.edition, (e) => { if (e === 'desktop') watchVersion(); }, { immediate: true });
</script>
