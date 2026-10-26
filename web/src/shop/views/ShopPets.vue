<template>
  <div class="stack lg">
    <template v-if="!id">
      <div class="row between wrap" style="gap:10px">
        <h1 class="sh-h1">{{ $t('حيواناتي') }}</h1>
        <UiButton v-if="shop?.appointments" variant="primary" icon="calendar" :to="`/s/${slug}/book`">{{ $t('احجز ميعاد') }}</UiButton>
      </div>
      <UiEmpty v-if="!shopper" icon="paw" :title="$t('سجّل دخول تشوف حيواناتك')" :text="$t('كارنيه التطعيمات ومواعيدها وروشتة كل زيارة، على موبايلك.')">
        <UiButton variant="primary" :to="`/s/${slug}/login?next=${encodeURIComponent(`/s/${slug}/pets`)}`">{{ $t('دخول') }}</UiButton>
      </UiEmpty>
      <UiSkeleton v-else-if="!list" :lines="5" />
      <UiEmpty v-else-if="!list.items.length" icon="paw" :title="$t('مفيش حيوانات على رقمك')" :text="$t('أول زيارة للعيادة، ملف حيوانك بيتعمل ويظهر هنا.')" />
      <RouterLink v-for="p in list?.items || []" :key="p.id" :to="`/s/${slug}/pets/${p.id}`" class="sh-card spp-card">
        <PetAvatar :name="p.name" :species="p.species" :src="ownerPetPhoto(slug, p.photo_media_id)" size="lg" />
        <span class="grow stack" style="gap:2px">
          <strong>{{ p.name }}</strong>
          <span class="caption t-2">{{ SPECIES()[p.species] }}<template v-if="p.breed">، {{ p.breed }}</template><template v-if="ageText(p.birth_date, list.today)">، {{ ageText(p.birth_date, list.today) }}</template></span>
          <span v-if="p.next" class="spp-next" :class="`t-${dueState(p.next.next_due_on, list.today).tone}`">
            <UiIcon :name="dueState(p.next.next_due_on, list.today).tone === 'bad' ? 'alert' : 'syringe'" :size="14" />
            {{ $t('{0}: {1}', [p.next.name, dueState(p.next.next_due_on, list.today).tone === 'ok' ? dayText(p.next.next_due_on) : dueState(p.next.next_due_on, list.today).text]) }}
          </span>
        </span>
        <UiIcon name="chevron-left" :size="18" class="t-3" />
      </RouterLink>
    </template>

    <template v-else>
      <RouterLink :to="`/s/${slug}/pets`" class="vv-back"><UiIcon name="chevron-right" :size="16" />{{ $t('حيواناتي') }}</RouterLink>
      <UiSkeleton v-if="!one" :lines="8" />
      <template v-else>
        <section class="sh-card spp-head">
          <PetAvatar :name="one.pet.name" :species="one.pet.species" :src="ownerPetPhoto(slug, one.pet.photo_media_id, 'md')" size="xl" />
          <div class="stack" style="gap:4px">
            <h1 class="sh-h1" style="margin:0">{{ one.pet.name }}</h1>
            <span class="sm t-2">{{ SPECIES()[one.pet.species] }}<template v-if="one.pet.breed">، {{ one.pet.breed }}</template></span>
            <span class="caption t-3">{{ [ageText(one.pet.birth_date, one.today), SEX()[one.pet.sex], one.pet.weight_kg != null ? `${kg(one.pet.weight_kg)} ${$t('كجم')}` : ''].filter(Boolean).join('، ') }}</span>
          </div>
        </section>
        <section class="stack" style="gap:10px">
          <h2 class="spp-h">{{ $t('الكارنيه') }}</h2>
          <VaccineStamps :items="one.vaccinations" :today="one.today" :empty="$t('لسه مفيش تطعيمات متسجلة.')" />
        </section>
        <section v-if="soon.length" class="sh-card stack" style="gap:6px">
          <strong class="sm">{{ $t('الجاي') }}</strong>
          <div v-for="x in soon" :key="x.name" class="row between sm"><span>{{ x.name }}</span><span :class="`t-${dueState(x.next_due_on, one.today).tone === 'ok' ? '2' : dueState(x.next_due_on, one.today).tone}`">{{ dueState(x.next_due_on, one.today).tone === 'ok' ? dayText(x.next_due_on) : dueState(x.next_due_on, one.today).text }}</span></div>
          <UiButton v-if="shop?.appointments" size="sm" variant="outline" icon="calendar" :to="`/s/${slug}/book`" style="align-self:flex-start;margin-top:6px">{{ $t('احجز ميعاد') }}</UiButton>
        </section>
        <section class="stack" style="gap:10px">
          <h2 class="spp-h">{{ $t('الزيارات') }}</h2>
          <p v-if="!one.visits.length" class="caption t-3" style="margin:0">{{ $t('لسه مفيش زيارات.') }}</p>
          <details v-for="x in one.visits" :key="x.id" class="sh-card spp-visit">
            <summary><span class="spp-d">{{ dayText(dayOf(x.arrived_at)) }}</span><strong class="grow sm">{{ x.diagnosis || KINDS()[x.kind] }}</strong><UiIcon name="chevron-down" :size="16" class="t-3" /></summary>
            <div class="stack" style="gap:6px;margin-top:10px">
              <div v-if="x.rx?.length"><span class="caption t-3">{{ $t('الروشتة') }}</span>
                <ul class="spp-rx"><li v-for="(r, i) in x.rx" :key="i"><strong>{{ r.name }}</strong> <span class="t-2">{{ [r.dose, r.times, r.days ? $t('لمدة {0} يوم', [r.days]) : ''].filter(Boolean).join('، ') }}</span></li></ul>
              </div>
              <span v-if="x.next_visit_on" class="sm">{{ $t('المتابعة: {0}', [dayText(x.next_visit_on, true)]) }}</span>
              <span v-if="x.vet_label" class="caption t-3">{{ x.vet_label }}</span>
            </div>
          </details>
        </section>
      </template>
    </template>
  </div>
</template>
<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { UiButton, UiEmpty, UiIcon, UiSkeleton, toast } from '../../ui';
import { api, errText } from '../../api';
import { shop, shopper, slug } from '../store';
import { dayText } from '../../app/bookings';
import { KINDS, SEX, SPECIES, ageText, dueState, kg, ownerPetPhoto } from '../../app/vet';
import PetAvatar from '../../app/components/PetAvatar.vue';
import VaccineStamps from '../../app/components/VaccineStamps.vue';
import '../../app/bookings.css';
import '../../app/vet.css';

/** The owner's pets in their pocket: each one's vaccine card, what is due next, and what the doctor prescribed. */
const route = useRoute();
const id = computed(() => (route.params.id ? String(route.params.id) : ''));
const tz = computed(() => shop.value?.timezone || 'Africa/Cairo');
const dayOf = (s: string) => new Date(s).toLocaleDateString('en-CA', { timeZone: tz.value });
const list = ref<any>(null); const one = ref<any>(null);
const soon = computed(() => (one.value?.due || []).filter((x: any) => x.next_due_on).slice(0, 5));
async function load() {
  if (!shopper.value) return;
  try {
    if (id.value) { one.value = null; one.value = await api.get(`/api/v1/shop/${slug.value}/pets/${id.value}`); }
    else { list.value = await api.get(`/api/v1/shop/${slug.value}/pets`); }
  } catch (e) { toast.error(errText(e)); if (!id.value) list.value = { items: [], today: '' }; }
}
watch([id, shopper], load, { immediate: true });
</script>
<style>
.spp-card{align-items:center;color:var(--ink);text-decoration:none}
.spp-next{display:inline-flex;align-items:center;gap:6px;margin-top:4px;font-size:var(--fs-sm);font-weight:600}
.spp-next.t-ok{color:var(--ink-2);font-weight:400}
.spp-head{align-items:center;gap:18px}
.spp-h{margin:0;font-size:var(--fs-h3)}
.spp-visit{flex-direction:column;gap:0}
.spp-visit summary{display:flex;align-items:center;gap:10px;cursor:pointer;list-style:none}
.spp-visit summary::-webkit-details-marker{display:none}
.spp-visit[open] summary .ui-icon:last-child{transform:rotate(180deg)}
.spp-d{width:84px;flex:none;font-size:12px;color:var(--ink-3);font-variant-numeric:tabular-nums}
.spp-rx{margin:4px 0 0;padding-inline-start:18px;font-size:var(--fs-sm)}
</style>
