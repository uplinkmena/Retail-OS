<template>
  <div class="stack lg">
    <section class="stack sm-gap">
      <h2 class="sm">{{ $t('كلمنا') }}</h2>
      <p class="caption t-3">{{ $t('اقترح صنف، أو قول لنا حصل إيه. بنقرا كل حاجة.') }}</p>
      <div class="sh-card stack sm-gap">
        <UiField :label="$t('الموضوع')" v-slot="x"><UiSelect :id="x.id" v-model="form.kind" :options="kindOptions" /></UiField>
        <UiField :label="$t('العنوان')" required v-slot="x"><UiInput :id="x.id" v-model="form.subject" :placeholder="$t('مثال: عايز عصير مانجا')" /></UiField>
        <UiField :label="$t('التفاصيل')" v-slot="x"><UiTextarea :id="x.id" v-model="form.body" :rows="3" /></UiField>
        <UiButton variant="primary" :loading="busy" :disabled="form.subject.trim().length < 3" @click="send">{{ $t('ابعت') }}</UiButton>
      </div>
    </section>

    <section v-if="requests.length" class="stack sm-gap">
      <h2 class="sm">{{ $t('اللي بعتّه') }}</h2>
      <div v-for="r in requests" :key="r.id" class="sh-card stack sm-gap">
        <div class="row between">
          <strong class="sm">{{ r.subject }}</strong>
          <UiBadge :tone="TONE[r.status] || 'neutral'">{{ STATUS[r.status] || r.status }}</UiBadge>
        </div>
        <span class="caption t-3">{{ fmtRel(r.created_at) }} · <span class="mono ltr">{{ r.code }}</span></span>
        <p v-if="r.reply" class="sh-reply sm">{{ r.reply }}</p>
      </div>
    </section>

    <!-- the waiting list: things that were out of stock when they were wanted -->
    <section v-if="alerts.length" class="stack sm-gap">
      <h2 class="sm">{{ $t('مستني يرجع') }}</h2>
      <div v-for="a in alerts" :key="a.id" class="sh-card">
        <ProductThumb :src="a.image_url" :name="a.name" />
        <div class="stack grow" style="gap:2px">
          <strong class="sm">{{ a.name }}</strong>
          <span class="caption t-3">{{ $t('هنبعتلك أول ما يرجع') }}</span>
        </div>
        <UiButton size="sm" variant="ghost" icon="close" :aria-label="$t('شيله')" @click="drop(a)" />
      </div>
    </section>
  </div>
</template>
<script setup lang="ts">
import { reactive, ref } from 'vue';
import ProductThumb from '../../app/components/ProductThumb.vue';
import { UiBadge, UiButton, UiField, UiInput, UiSelect, UiTextarea, fmtRel, toast } from '../../ui';
import { api, errText } from '../../api';
import { slug } from '../store';
import { t } from '../../i18n';

/** Everything a customer wants to say to the shop, and everything they are waiting for, on one page. */
const requests = ref<any[]>([]); const alerts = ref<any[]>([]); const busy = ref(false);
const form = reactive({ kind: 'suggestion', subject: '', body: '' });
const kindOptions = [
  { value: 'suggestion', label: t('اقتراح') }, { value: 'product', label: t('صنف عايزه') },
  { value: 'complaint', label: t('شكوى') }, { value: 'other', label: t('حاجة تانية') },
];
const STATUS: Record<string, string> = { new: t('مستنية'), in_progress: t('بنشوفه'), answered: t('اترد عليها'), closed: t('اتقفلت') };
const TONE: Record<string, any> = { new: 'warning', in_progress: 'info', answered: 'success', closed: 'neutral' };

async function load() {
  const base = `/api/v1/shop/${slug.value}`;
  const [a, b] = await Promise.allSettled([api.get(`${base}/requests`), api.get(`${base}/stock-alerts`)]);
  if (a.status === 'fulfilled') requests.value = a.value.items;
  if (b.status === 'fulfilled') alerts.value = b.value.items;
}
async function send() {
  busy.value = true;
  try {
    await api.post(`/api/v1/shop/${slug.value}/requests`, { kind: form.kind, subject: form.subject.trim(), body: form.body.trim() || null });
    toast.success(t('وصلت — شكرًا.'));
    form.subject = ''; form.body = '';
    await load();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
async function drop(a: any) {
  try { await api.del(`/api/v1/shop/${slug.value}/stock-alerts/${a.id}`); alerts.value = alerts.value.filter((x) => x.id !== a.id); }
  catch (e) { toast.error(errText(e)); }
}
load();
</script>
<style>
.sh-reply{padding:10px 12px;border-radius:var(--r-2);background:var(--tile-2);border-inline-start:3px solid var(--brand)}
</style>
