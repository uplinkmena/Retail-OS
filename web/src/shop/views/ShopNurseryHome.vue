<template>
  <div class="stack lg pn">
    <!-- a visitor: what this nursery is, sign in, or ask for a place -->
    <template v-if="!shopper">
      <section class="pn-hero">
        <img v-if="shop?.branding?.logo_url" :src="shop.branding.logo_url" alt="" class="pn-logo" />
        <h1>{{ shop?.name }}</h1>
        <p class="t-2">{{ $t('تابع يوم طفلك بالصور، استلم إشعار وصوله وتسليمه، واعرف مصروفاته — من موبايلك.') }}</p>
        <div class="stack" style="width:100%;max-width:360px">
          <UiButton variant="primary" icon="user" block :to="`/s/${slug}/login?next=/s/${slug}`">{{ $t('دخول أولياء الأمور') }}</UiButton>
          <UiButton variant="secondary" icon="plus" block :to="`/s/${slug}/join`">{{ $t('سجّل ابنك') }}</UiButton>
        </div>
      </section>
      <section v-if="info" class="panel"><div class="panel-body stack sm-gap">
        <div class="row between"><span class="sm t-2">{{ $t('المواعيد') }}</span><span class="sm num">{{ info.opens_at }} – {{ info.closes_at }}</span></div>
        <div v-if="info.rooms.length" class="stack sm-gap"><span class="sm t-2">{{ $t('الفصول') }}</span>
          <div class="row" style="gap:6px"><span v-for="r in info.rooms" :key="r.name" class="pn-chip">{{ r.name }} · {{ ageFrom(r.age_from_months) }} – {{ ageText(r.age_to_months) }}</span></div></div>
      </div></section>
    </template>

    <!-- a parent -->
    <template v-else>
      <header class="stack" style="gap:2px"><h1 class="pn-hi">{{ $t('أهلاً {0}', [shopper.name?.split(' ')[0] || '']) }}</h1><span class="caption t-3">{{ todayText }}</span></header>
      <UiSkeleton v-if="!me" :lines="5" />
      <template v-else>
        <UiEmpty v-if="!me.children.length" icon="baby" :title="$t('رقمك مش مربوط بأي طفل')" :text="$t('كلّم إدارة الحضانة عشان يضيفوك لقائمة ابنك أو بنتك.')" />
        <router-link v-for="k in me.children" :key="k.id" :to="`/s/${slug}/child/${k.id}`" class="pn-kid">
          <ChildAvatar :name="k.name" :src="familyPhoto(slug, k.photo_media_id, 'md')" :color="k.room_color" size="lg" />
          <span class="grow stack" style="gap:4px;min-width:0">
            <strong>{{ k.nickname || k.name }}</strong>
            <span class="caption t-3">{{ [k.age, k.room].filter(Boolean).join(' · ') }}</span>
            <span class="row" style="gap:6px">
              <UiBadge :tone="STATE_TONE[k.state]" dot>{{ stateText(k) }}</UiBadge>
              <UiBadge v-if="k.entries_today" tone="info">{{ $t('{0} تحديث النهارده', [k.entries_today]) }}</UiBadge>
              <UiBadge v-if="k.incidents_open" tone="warning">{{ $t('موقف محتاج تأكيدك') }}</UiBadge>
            </span>
          </span>
          <UiIcon name="chevron" :size="18" class="t-3 pn-go" />
        </router-link>
        <UiAlert v-if="me.owes > 0" tone="warning" :title="$t('مصروفات مستحقة')">{{ $t('عليك {0} — التفاصيل في صفحة كل طفل.', [fmtMoney(me.owes, shop?.currency || 'EGP')]) }}</UiAlert>

        <section v-if="me.pass" class="panel pn-pass">
          <div class="panel-body stack" style="align-items:center;text-align:center">
            <span class="caption t-3">{{ $t('تصريح الاستلام بتاعك') }}</span>
            <strong>{{ me.pass.name }}</strong>
            <div class="pn-code" v-html="barcode"></div>
            <span class="caption t-3">{{ $t('اعرضه على البوابة وإنت بتستلم. أي حد تاني محتاج تصريح باسمه من الحضانة.') }}</span>
            <a :href="me.pass.link" class="ui-btn secondary">{{ $t('افتح التصريح بالصورة') }}</a>
          </div>
        </section>
      </template>
    </template>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import ChildAvatar from '../../app/components/ChildAvatar.vue';
import { UiAlert, UiBadge, UiButton, UiEmpty, UiIcon, UiSkeleton, fmtMoney, toast } from '../../ui';
import { api, errText } from '../../api';
import { shop, shopper, slug } from '../store';
import { t, dateLocale } from '../../i18n';
import { toSvg } from '../../lib/barcode';
import { STATE, STATE_TONE, ageFrom, ageText, familyPhoto, timeIn } from '../../app/nursery';

/** The nursery's app, front door: for a visitor, sign in or ask for a place; for a parent, their children today. */
const me = ref<any>(null); const info = ref<any>(null);
const tm = (s: any) => timeIn(s, shop.value?.timezone || 'Africa/Cairo');
const todayText = computed(() => new Date().toLocaleDateString(dateLocale(), { timeZone: shop.value?.timezone || 'Africa/Cairo', weekday: 'long', day: 'numeric', month: 'long' }));
const barcode = computed(() => (me.value?.pass ? toSvg(me.value.pass.code, { module: 2, height: 64, text: true }) : ''));
function stateText(k: any) {
  if (k.state === 'in') return t('في الحضانة من {0}', [tm(k.in_at)]);
  if (k.state === 'out') return t('اتسلّم {0}', [tm(k.out_at)]);
  if (k.state === 'excused') return t('معتذر النهارده');
  if (k.state === 'absent') return t('ماوصلش النهارده');
  return STATE()[k.state] || '';
}
async function load() {
  if (shopper.value) { try { me.value = await api.get(`/api/v1/shop/${slug.value}/nursery/me`); } catch (e) { toast.error(errText(e)); } }
  else { try { info.value = await api.get(`/api/v1/shop/${slug.value}/nursery/info`); } catch { /* the page still works */ } }
}
watch(shopper, load);
onMounted(load);
</script>
<style>
.pn-hero{display:flex;flex-direction:column;align-items:center;text-align:center;gap:12px;padding:24px 8px}
.pn-hero h1{margin:0;font-size:24px}
.pn-logo{width:84px;height:84px;border-radius:20px;object-fit:contain;background:#fff}
.pn-chip{padding:4px 10px;border-radius:99px;background:var(--tile-2);font-size:var(--fs-sm)}
.pn-hi{margin:0;font-size:22px}
.pn-kid{display:flex;gap:14px;align-items:center;padding:14px;border:1px solid var(--line);border-radius:var(--r-3);background:var(--tile);color:var(--ink);text-decoration:none!important}
.pn-kid:hover{border-color:var(--brand)}
[dir=rtl] .pn-go{transform:scaleX(-1)}
.pn-code{background:#fff;padding:8px 12px;border-radius:var(--r-2)}
.pn-code svg{max-width:100%;height:auto}
</style>
