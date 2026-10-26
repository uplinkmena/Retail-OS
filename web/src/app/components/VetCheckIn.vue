<template>
  <UiDrawer :open="open" :title="$t('استقبال حالة')" :subtitle="appointment ? $t('ميعاد {0}', [appointment.customer_label]) : $t('الموبايل أو اسم الحيوان، وبعدين السبب')" width="460px" @close="$emit('close')">
    <div class="stack vci">
      <template v-if="!fresh">
        <UiField :label="$t('صاحب الحيوان')" v-slot="x">
          <UiInput :id="x.id" ref="first" v-model="q" icon="search" :placeholder="$t('رقم الموبايل أو اسم الحيوان')" autocomplete="off" @enter="enter" />
        </UiField>
        <p v-if="busy" class="caption t-3" role="status">{{ $t('بندوّر…') }}</p>
        <div v-for="o in owners" :key="o.id" class="vci-owner">
          <div class="vci-oh"><strong>{{ o.name }}</strong><span class="vci-ph">{{ o.phone }}</span></div>
          <div class="vci-pets" role="radiogroup" :aria-label="$t('حيوانات {0}', [o.name])">
            <button v-for="p in o.pets" :key="p.id" type="button" role="radio" :aria-checked="pet?.id === p.id" class="vci-pet" :class="{ on: pet?.id === p.id }" @click="pet = p">
              <PetAvatar :name="p.name" :species="p.species" :src="petPhoto(p.photo_media_id)" size="sm" :alert="!!p.alerts" />
              <span class="vci-pn"><strong>{{ p.name }}</strong><span>{{ SPECIES()[p.species] }}<template v-if="p.breed">، {{ p.breed }}</template></span></span>
            </button>
            <button type="button" class="vci-add" @click="startFresh(o)"><UiIcon name="plus" :size="14" />{{ $t('حيوان جديد') }}</button>
          </div>
        </div>
        <p v-if="searched && !owners.length && !busy" class="vci-miss">{{ $t('مفيش حد بالرقم ده.') }}</p>
        <UiButton v-if="searched || q.trim().length >= 2" variant="outline" icon="plus" @click="startFresh(null)">{{ $t('صاحب حيوان جديد') }}</UiButton>
      </template>

      <template v-else>
        <div class="row between"><strong>{{ fresh.customer_id ? $t('حيوان جديد لـ{0}', [fresh.owner_name]) : $t('صاحب حيوان جديد') }}</strong><UiButton size="sm" variant="ghost" @click="fresh = null">{{ $t('رجوع للبحث') }}</UiButton></div>
        <template v-if="!fresh.customer_id">
          <UiField :label="$t('اسم صاحب الحيوان')" v-slot="x"><UiInput :id="x.id" v-model="fresh.owner_name" autocomplete="off" /></UiField>
          <UiField :label="$t('الموبايل')" :hint="$t('عليه بتوصل مواعيد التطعيم')" v-slot="x"><UiInput :id="x.id" v-model="fresh.phone" type="tel" dir="ltr" inputmode="tel" /></UiField>
        </template>
        <UiField :label="$t('اسم الحيوان')" v-slot="x"><UiInput :id="x.id" v-model="fresh.pet_name" :placeholder="$t('لوسي')" /></UiField>
        <fieldset class="vci-set">
          <legend>{{ $t('النوع') }}</legend>
          <div class="vci-chips"><button v-for="(l, k) in SPECIES()" :key="k" type="button" class="bk-chip" :class="{ on: fresh.species === k }" :aria-pressed="fresh.species === k" @click="fresh.species = k">{{ l }}</button></div>
        </fieldset>
        <UiField :label="$t('السلالة (اختياري)')" v-slot="x"><UiInput :id="x.id" v-model="fresh.breed" :placeholder="fresh.species === 'dog' ? $t('جيرمن') : $t('شيرازي')" /></UiField>
      </template>

      <fieldset v-if="pet || fresh" class="vci-set">
        <legend>{{ $t('جاي ليه؟') }}</legend>
        <div class="vci-chips"><button v-for="(l, k) in KINDS()" :key="k" type="button" class="bk-chip" :class="{ on: kind === k }" :aria-pressed="kind === k" @click="kind = k">{{ l }}</button></div>
      </fieldset>
      <UiField v-if="pet || fresh" :label="$t('الشكوى (اختياري)')" v-slot="x"><UiInput :id="x.id" v-model="complaint" :placeholder="$t('مش بياكل من يومين')" /></UiField>
      <UiAlert v-if="pet?.alerts" tone="danger">{{ $t('انتبه: {0}', [pet.alerts]) }}</UiAlert>
    </div>
    <template #footer>
      <UiButton variant="primary" icon="check" block :disabled="!ready" :loading="sending" @click="send">{{ $t('دخّله الدور') }}</UiButton>
    </template>
  </UiDrawer>
</template>
<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { UiAlert, UiButton, UiDrawer, UiField, UiIcon, UiInput, toast } from '../../ui';
import { api, errText } from '../../api';
import { t } from '../../i18n';
import PetAvatar from './PetAvatar.vue';
import { KINDS, SPECIES, petPhoto } from '../vet';
import '../bookings.css';

/** Reception: phone → the pet → why it came → into the queue. A new owner and pet are written here, not elsewhere. */
const props = defineProps<{ open: boolean; appointment?: any | null; presetPet?: any | null }>();
const emit = defineEmits<{ (e: 'close'): void; (e: 'done', visit: any): void }>();
const q = ref(''); const owners = ref<any[]>([]); const busy = ref(false); const searched = ref(false);
const pet = ref<any>(null); const kind = ref('consult'); const complaint = ref(''); const sending = ref(false);
const fresh = ref<any>(null); const first = ref<any>(null);
let timer: any = null;
watch(q, (v) => {
  clearTimeout(timer); pet.value = null;
  if (v.trim().length < 2) { owners.value = []; searched.value = false; return; }
  timer = setTimeout(search, 280);
});
async function search() {
  busy.value = true;
  try { owners.value = (await api.get(`/api/v1/vet/owners?q=${encodeURIComponent(q.value.trim())}`)).items; searched.value = true;
    const all = owners.value.flatMap((o) => o.pets); if (all.length === 1) pet.value = all[0]; }
  catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
function enter() { const all = owners.value.flatMap((o) => o.pets); if (all.length) pet.value = all[0]; }
function startFresh(o: any | null) {
  const digits = q.value.replace(/\D/g, '');
  fresh.value = { customer_id: o?.id || null, owner_name: o?.name || (digits.length < 6 ? q.value.trim() : ''), phone: digits.length >= 6 ? q.value.trim() : '', pet_name: '', species: 'cat', breed: '' };
  pet.value = null;
}
const ready = computed(() => !!pet.value || (!!fresh.value && fresh.value.pet_name.trim().length >= 1 && (fresh.value.customer_id || (fresh.value.owner_name.trim().length >= 2 && fresh.value.phone.replace(/\D/g, '').length >= 8))));
async function send() {
  sending.value = true;
  try {
    let petId = pet.value?.id;
    if (!petId) {
      const f = fresh.value; const body = { name: f.pet_name.trim(), species: f.species, breed: f.breed.trim() || null };
      petId = f.customer_id ? (await api.post('/api/v1/vet/pets', { ...body, customer_id: f.customer_id })).id
        : (await api.post('/api/v1/vet/owners', { name: f.owner_name.trim(), phone: f.phone.trim(), pet: body })).pet.id;
    }
    const v = await api.post('/api/v1/vet/visits', { pet_id: petId, kind: kind.value, complaint: complaint.value.trim() || null, appointment_id: props.appointment?.id || null });
    toast.success(v.again ? t('{0} في الدور أصلًا — رقم {1}', [pet.value?.name || fresh.value?.pet_name, v.queue_no]) : t('دخل الدور — رقم {0}', [v.queue_no]));
    emit('done', v); reset();
  } catch (e) { toast.error(errText(e)); } finally { sending.value = false; }
}
function reset() { q.value = ''; owners.value = []; pet.value = null; kind.value = 'consult'; complaint.value = ''; fresh.value = null; searched.value = false; }
watch(() => props.open, async (v) => {
  if (!v) return;
  reset();
  if (props.presetPet) { owners.value = [{ id: props.presetPet.customer_id, name: props.presetPet.owner_name || '', phone: props.presetPet.owner_phone || '', pets: [props.presetPet] }]; pet.value = props.presetPet; }
  else if (props.appointment?.phone) q.value = props.appointment.phone;
  await nextTick(); first.value?.$el?.querySelector?.('input')?.focus?.();
});
</script>
<style>
.vci-owner{display:flex;flex-direction:column;gap:8px;padding:12px;border:1px solid var(--line);border-radius:var(--r-2);background:var(--tile)}
.vci-oh{display:flex;justify-content:space-between;align-items:baseline;gap:8px}
.vci-ph{direction:ltr;font-variant-numeric:tabular-nums;color:var(--ink-3);font-size:var(--fs-sm)}
.vci-pets{display:flex;flex-direction:column;gap:6px}
.vci-pet{display:flex;align-items:center;gap:10px;min-height:52px;padding:6px 10px;border:1px solid var(--line);border-radius:var(--r-2);background:var(--tile);color:var(--ink);text-align:start;cursor:pointer}
.vci-pet:hover{border-color:var(--line-strong)}
.vci-pet.on{border-color:var(--brand);box-shadow:0 0 0 1px var(--brand) inset;background:color-mix(in srgb,var(--brand) 6%,var(--tile))}
.vci-pn{display:flex;flex-direction:column;font-size:var(--fs-sm)}
.vci-pn span{color:var(--ink-3);font-size:12px}
.vci-add{align-self:flex-start;display:inline-flex;align-items:center;gap:6px;min-height:36px;padding:0 10px;border:0;background:none;color:var(--brand-text, var(--brand));font-size:var(--fs-sm);cursor:pointer}
.vci-miss{margin:0;color:var(--ink-2);font-size:var(--fs-sm)}
.vci-set{border:0;margin:0;padding:0;display:flex;flex-direction:column;gap:8px}
.vci-set legend{padding:0;margin-bottom:8px;font-size:var(--fs-sm);font-weight:600;color:var(--ink)}
.vci-chips{display:flex;flex-wrap:wrap;gap:8px}
</style>
