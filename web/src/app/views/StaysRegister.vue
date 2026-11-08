<template>
  <div class="stack lg">
    <PageHeader :title="$t('سجل النزلاء')" :description="$t('كل اللي بات في المكان ليلة اليوم ده ببيانات إثباتهم، زي ما سجل النزلاء بيطلب.')">
      <template #actions>
        <UiInput v-model="date" type="date" class="tf-month" :aria-label="$t('اليوم')" @update:model-value="load" />
        <UiButton variant="outline" icon="printer" @click="print">{{ $t('اطبع') }}</UiButton>
      </template>
    </PageHeader>
    <section class="panel">
      <UiSkeleton v-if="!items" :lines="6" style="padding:18px" />
      <UiEmpty v-else-if="!items.length" icon="users" :title="$t('مفيش نزلاء الليلة دي')" />
      <div v-else class="tr-scroll"><table class="tr-table">
        <thead><tr><th>{{ $t('الاسم') }}</th><th>{{ $t('الإثبات') }}</th><th>{{ $t('الجنسية') }}</th><th>{{ $t('الوحدة') }}</th><th>{{ $t('من') }}</th><th>{{ $t('لحد') }}</th><th>{{ $t('الحجز') }}</th></tr></thead>
        <tbody><tr v-for="(g, i) in items" :key="i">
          <td><strong>{{ g.name }}</strong><span v-if="g.relation" class="caption t-3">، {{ g.relation }}</span></td>
          <td dir="ltr" class="mono">{{ g.id_kind === 'passport' ? 'P ' : '' }}{{ g.id_number }}</td><td>{{ g.nationality || $t('مصري') }}</td>
          <td>{{ g.units }}</td><td>{{ dayText(g.s_on) }}</td><td>{{ dayText(g.e_on) }}</td><td class="mono">{{ g.code }}</td>
        </tr></tbody>
      </table></div>
    </section>
  </div>
</template>
<script setup lang="ts">
import { onMounted, ref } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiButton, UiEmpty, UiInput, UiSkeleton, toast } from '../../ui';
import { api, errText } from '../../api';
import { me } from '../session';
import { dayText } from '../bookings';
import '../trades.css';

/** The guest register of a night. */
const date = ref(new Date().toLocaleDateString('en-CA', { timeZone: me.value?.tenant.timezone || 'Africa/Cairo' }));
const items = ref<any[] | null>(null);
async function load() { items.value = null; try { items.value = (await api.get(`/api/v1/stays/register?date=${date.value}`)).items; } catch (e) { toast.error(errText(e)); items.value = []; } }
const print = () => window.print();
onMounted(load);
</script>
<style>
.tf-month{max-width:180px}
</style>
