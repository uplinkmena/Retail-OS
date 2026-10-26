<template>
  <NurseryHome v-if="hasModule('nursery')" />
  <EventsHome v-else-if="hasModule('events_hall') && can('events.view')" />
  <RentalHome v-else-if="hasModule('rental') && can('rental.view')" />
  <LaundryHome v-else-if="hasModule('laundry') && can('laundry.view')" />
  <BakeryHome v-else-if="me?.tenant.template === 'BAKERY' && hasModule('bakery_supply') && can('supply.view')" />
  <Overview v-else />
</template>
<script setup lang="ts">
import { defineAsyncComponent } from 'vue';
import { can, hasModule, me } from '../session';
/** The first screen: a nursery, a hall, a rental shop or a laundry opens on its own day; every other business on the store overview. */
const NurseryHome = defineAsyncComponent(() => import('./NurseryHome.vue'));
const EventsHome = defineAsyncComponent(() => import('./EventsHome.vue'));
const RentalHome = defineAsyncComponent(() => import('./RentalHome.vue'));
const LaundryHome = defineAsyncComponent(() => import('./LaundryHome.vue'));
const BakeryHome = defineAsyncComponent(() => import('./BakeryHome.vue'));
const Overview = defineAsyncComponent(() => import('./Overview.vue'));
</script>
