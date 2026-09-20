<template>
  <template v-if="route.meta.public || route.meta.bare"><router-view /></template>
  <ShopShell v-else-if="route.meta.shop"><router-view v-slot="{ Component }"><Transition name="page" mode="out-in"><component :is="Component" :key="route.path" /></Transition></router-view></ShopShell>
  <PlatformShell v-else-if="route.meta.platform"><router-view v-slot="{ Component }"><Transition name="page" mode="out-in"><component :is="Component" :key="route.path" /></Transition></router-view></PlatformShell>
  <AppShell v-else><router-view v-slot="{ Component }"><Transition name="page" mode="out-in"><component :is="Component" :key="route.path" /></Transition></router-view></AppShell>
  <UiFeedbackHost />
</template>
<script setup lang="ts">
import { useRoute } from 'vue-router';
import AppShell from '../shell/AppShell.vue';
import PlatformShell from '../shell/PlatformShell.vue';
import ShopShell from '../shop/ShopShell.vue';
import { UiFeedbackHost } from '../ui';
const route = useRoute();
</script>
