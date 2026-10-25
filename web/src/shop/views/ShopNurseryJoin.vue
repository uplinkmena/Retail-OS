<template>
  <div class="stack lg pn">
    <header class="stack" style="gap:4px"><h1 class="pn-hi">{{ $t('سجّل ابنك في {0}', [shop?.name || '']) }}</h1><p class="sm t-2" style="margin:0">{{ $t('ابعت بياناتك والحضانة هتكلّمك تحدد معاك ميعاد زيارة.') }}</p></header>
    <section v-if="done" class="panel"><div class="panel-body stack" style="align-items:center;text-align:center">
      <UiIcon name="check" :size="36" class="t-ok" />
      <strong>{{ $t('وصلنا طلبك') }}</strong>
      <span class="sm t-2">{{ $t('رقم الطلب {0} — هنكلّمك قريب إن شاء الله.', [done]) }}</span>
      <UiButton variant="ghost" :to="`/s/${slug}`">{{ $t('رجوع') }}</UiButton>
    </div></section>
    <form v-else class="panel" @submit.prevent="send"><div class="panel-body stack">
      <UiField :label="$t('اسم الطفل')" required v-slot="x"><UiInput :id="x.id" v-model="f.child_name" autocomplete="off" /></UiField>
      <UiField :label="$t('تاريخ الميلاد')" v-slot="x"><UiInput :id="x.id" v-model="f.birthdate" type="date" dir="ltr" /></UiField>
      <UiField :label="$t('اسمك')" required v-slot="x"><UiInput :id="x.id" v-model="f.parent_name" autocomplete="name" /></UiField>
      <UiField :label="$t('موبايلك (واتساب)')" required v-slot="x"><UiInput :id="x.id" v-model="f.phone" dir="ltr" inputmode="tel" autocomplete="tel" /></UiField>
      <UiField :label="$t('البرنامج')" v-slot="x"><UiSelect :id="x.id" v-model="f.program" :options="[{ value: '', label: $t('لسه مش عارف') }, ...PROGRAMS()]" /></UiField>
      <UiField :label="$t('عايز يبدأ إمتى؟')" v-slot="x"><UiInput :id="x.id" v-model="f.wanted_start" type="date" dir="ltr" /></UiField>
      <UiField :label="$t('أي حاجة تحب الحضانة تعرفها')" v-slot="x"><UiTextarea :id="x.id" v-model="f.note" :rows="3" /></UiField>
      <UiAlert v-if="err" tone="danger">{{ err }}</UiAlert>
      <UiButton type="submit" variant="primary" block :disabled="f.child_name.trim().length < 2 || f.parent_name.trim().length < 2 || f.phone.replace(/\D/g, '').length < 8" :loading="busy">{{ $t('ابعت') }}</UiButton>
    </div></form>
  </div>
</template>
<script setup lang="ts">
import { reactive, ref } from 'vue';
import { UiAlert, UiButton, UiField, UiIcon, UiInput, UiSelect, UiTextarea } from '../../ui';
import { api, errText } from '../../api';
import { shop, slug } from '../store';
import { PROGRAMS } from '../../app/nursery';

/** A visitor asks for a place: it lands in the nursery's enquiries with a notification. */
const f = reactive({ child_name: '', birthdate: '', parent_name: '', phone: '', program: '', wanted_start: '', note: '' });
const busy = ref(false); const err = ref(''); const done = ref('');
async function send() {
  busy.value = true; err.value = '';
  try { const r = await api.post(`/api/v1/shop/${slug.value}/nursery/enquiry`, { ...f, birthdate: f.birthdate || null, program: f.program || null, wanted_start: f.wanted_start || null, note: f.note || null }); done.value = r.code; }
  catch (e) { err.value = errText(e); } finally { busy.value = false; }
}
</script>
