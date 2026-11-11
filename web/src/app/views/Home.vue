<template>
  <NurseryHome v-if="hasModule('nursery')" />
  <EventsHome v-else-if="hasModule('events_hall') && can('events.view')" />
  <StaysHome v-else-if="hasModule('stays') && can('rental.view')" />
  <RentalHome v-else-if="hasModule('rental') && can('rental.view')" />
  <LaundryHome v-else-if="hasModule('laundry') && can('laundry.view')" />
  <BakeryHome v-else-if="me?.tenant.template === 'BAKERY' && hasModule('bakery_supply') && can('supply.view')" />
  <ButcherHome v-else-if="hasModule('butchery') && can('butcher.view')" />
  <ContractorsHome v-else-if="hasModule('contractors') && can('contractor.view')" />
  <FloristHome v-else-if="hasModule('florist') && can('florist.view')" />
  <PharmacyHome v-else-if="hasModule('pharmacy') && can('pharmacy.view')" />
  <WalletsDesk v-else-if="me?.tenant.template === 'MOBILE_WALLETS' && hasModule('wallets') && can('wallet.view')" />
  <TutorHome v-else-if="hasModule('tutoring') && can('tutor.view')" />
  <GamingBoard v-else-if="hasModule('gaming') && can('gaming.view')" />
  <BookHome v-else-if="hasModule('bookshop') && can('book.view')" />
  <VetHome v-else-if="hasModule('vet_clinic') && can('vet.view')" />
  <PartsHome v-else-if="hasModule('auto_parts') && can('parts.view')" />
  <OpticsHome v-else-if="hasModule('optics') && can('job.view')" />
  <TailorHome v-else-if="hasModule('tailoring') && can('job.view')" />
  <PressHome v-else-if="hasModule('print_shop') && can('job.view')" />
  <JobsHome v-else-if="hasModule('workshop') && can('job.view')" />
  <PerfumeHome v-else-if="me?.tenant.template === 'PERFUMES' && hasModule('perfume_bar') && can('perfume.view')" />
  <Overview v-else />
</template>
<script setup lang="ts">
import { defineAsyncComponent } from 'vue';
import { can, hasModule, me } from '../session';
/** The first screen: a nursery, a hall, a rental shop, a laundry, a bakery or a perfume shop opens on its own day; every other business on the store overview. */
const NurseryHome = defineAsyncComponent(() => import('./NurseryHome.vue'));
const EventsHome = defineAsyncComponent(() => import('./EventsHome.vue'));
const StaysHome = defineAsyncComponent(() => import('./StaysHome.vue'));
const RentalHome = defineAsyncComponent(() => import('./RentalHome.vue'));
const LaundryHome = defineAsyncComponent(() => import('./LaundryHome.vue'));
const BakeryHome = defineAsyncComponent(() => import('./BakeryHome.vue'));
const ButcherHome = defineAsyncComponent(() => import('./ButcherHome.vue'));
const ContractorsHome = defineAsyncComponent(() => import('./ContractorsHome.vue'));
const FloristHome = defineAsyncComponent(() => import('./FloristHome.vue'));
const PharmacyHome = defineAsyncComponent(() => import('./PharmacyHome.vue'));
const WalletsDesk = defineAsyncComponent(() => import('./WalletsDesk.vue'));
const TutorHome = defineAsyncComponent(() => import('./TutorHome.vue'));
const GamingBoard = defineAsyncComponent(() => import('./GamingBoard.vue'));
const BookHome = defineAsyncComponent(() => import('./BookHome.vue'));
const VetHome = defineAsyncComponent(() => import('./VetHome.vue'));
const PartsHome = defineAsyncComponent(() => import('./PartsHome.vue'));
const JobsHome = defineAsyncComponent(() => import('./JobsHome.vue'));
const OpticsHome = defineAsyncComponent(() => import('./OpticsHome.vue'));
const TailorHome = defineAsyncComponent(() => import('./TailorHome.vue'));
const PressHome = defineAsyncComponent(() => import('./PressHome.vue'));
const PerfumeHome = defineAsyncComponent(() => import('./PerfumeHome.vue'));
const Overview = defineAsyncComponent(() => import('./Overview.vue'));
</script>
