<template>
  <NurseryHome v-if="hasModule('nursery')" />
  <Overview v-else />
</template>
<script setup lang="ts">
import { defineAsyncComponent } from 'vue';
import { hasModule } from '../session';
/** The first screen: a nursery opens on its own day; every other business on the store overview. */
const NurseryHome = defineAsyncComponent(() => import('./NurseryHome.vue'));
const Overview = defineAsyncComponent(() => import('./Overview.vue'));
</script>
