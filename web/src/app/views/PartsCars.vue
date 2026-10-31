<template>
  <div class="stack lg">
    <PageHeader :title="$t('عربيات العملاء')" :description="$t('كل عربية بلوحتها، وكل اللي اتركّب لها من عندك.')">
      <template #actions><UiButton v-if="can('parts.sell')" variant="primary" icon="plus" @click="carOpen = true">{{ $t('عربية جديدة') }}</UiButton></template>
    </PageHeader>
    <UiInput v-model="q" icon="search" :placeholder="$t('اللوحة أو اسم العميل أو موبايله أو الموديل أو الشاسيه')" :aria-label="$t('بحث')" style="max-width:520px" />
    <UiSkeleton v-if="!items" :lines="6" />
    <UiEmpty v-else-if="!items.length" icon="car" :title="q.trim() ? $t('مفيش عربية كده') : $t('لسه مفيش عربيات متسجلة')" :text="q.trim() ? '' : $t('سجّل عربية العميل مرة، وكل فاتورة بعد كده بتتكتب في تاريخها — تعرف ركّبت إيه وإمتى.')">
      <UiButton v-if="!q.trim() && can('parts.sell')" variant="primary" icon="plus" @click="carOpen = true">{{ $t('عربية جديدة') }}</UiButton>
    </UiEmpty>
    <div v-else class="pc-grid">
      <RouterLink v-for="c in items" :key="c.id" :to="`/parts/cars/${c.id}`" class="pc-card">
        <CarPlate :letters="c.plate_letters" :numbers="c.plate_numbers" />
        <span class="stack" style="gap:2px;min-width:0">
          <strong class="sm">{{ c.label || $t('موديل مش متسجل') }}</strong>
          <span class="caption t-2">{{ c.customer_name }}</span>
          <span class="caption t-3">{{ c.last_at ? $t('آخر مرة {0}', [dayText(dayIn(c.last_at, tz))]) : $t('لسه مااشترتش') }}</span>
        </span>
      </RouterLink>
    </div>
    <CarForm :open="carOpen" :tree="tree" @close="carOpen = false" @saved="(c: any) => { carOpen = false; router.push(`/parts/cars/${c.id}`); }" />
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiButton, UiEmpty, UiInput, UiSkeleton, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, me } from '../session';
import { dayText } from '../bookings';
import { dayIn } from '../parts';
import CarPlate from '../components/CarPlate.vue';
import CarForm from '../components/CarForm.vue';

/** The customers' cars, found by plate, name, phone, model or chassis — the latest served first. */
const router = useRouter();
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
const q = ref(''); const items = ref<any[] | null>(null); const tree = ref<any[]>([]); const carOpen = ref(false);
let timer: any = null;
async function load() { try { items.value = (await api.get(`/api/v1/parts/cars?q=${encodeURIComponent(q.value.trim())}`)).items; } catch (e) { toast.error(errText(e)); items.value = []; } }
watch(q, () => { clearTimeout(timer); timer = setTimeout(load, 250); });
onMounted(async () => { load(); try { tree.value = (await api.get('/api/v1/parts/setup')).tree; } catch { /* the form shows no models */ } });
</script>
<style>
.pc-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:12px}
.pc-card{display:flex;align-items:center;gap:14px;padding:14px;border:1px solid var(--line);border-radius:var(--r-2);background:var(--surface);color:inherit;text-decoration:none}
.pc-card:hover{border-color:var(--line-strong)}
</style>
