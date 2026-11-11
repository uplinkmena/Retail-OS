<template>
  <section class="panel">
    <div class="panel-head"><h2>{{ $t('المبيعات على موبايلك') }}</h2></div>
    <div class="panel-body stack">
      <p class="sm t-2" style="margin:0">{{ $t('وانت برّه المحل: البرنامج بيبعت ملخص مبيعات النهارده لحسابك على UPLINKO كل 10 دقايق طول ما فيه نت، وتشوفه من موبايلك من أي مكان: إجمالي النهارده وعدد الفواتير، الكاش والفيزا والمحافظ، المبيعات كل ساعة، أكتر 5 أصناف اتباعت، واللي المفروض في كل درج دلوقتي.') }}</p>
      <p class="caption t-3" style="margin:0">{{ $t('مفيش أي حاجة تانية بتطلع: لا أصناف ولا أسعار ولا عملاء. ولو قفلتها بتقف على طول.') }}</p>
      <UiSkeleton v-if="!s" :lines="2" />
      <template v-else>
        <div class="ns-state" :class="{ on: s.on }"><span class="ns-dot" aria-hidden="true"></span>
          <strong>{{ s.on ? $t('شغالة') : $t('مقفولة') }}</strong>
          <span v-if="s.on && s.at" class="caption t-2">{{ s.ok ? $t('آخر إرسال {0}', [fmtRel(s.at)]) : $t('آخر محاولة {0}: {1}', [fmtRel(s.at), why(s.reason)]) }}</span>
        </div>
        <div v-if="s.on" class="tr-sum"><span>{{ $t('على موبايلك افتح بوابة العميل:') }} <b dir="ltr">control.uplinko-tech.com/portal</b></span></div>
        <div class="row" style="justify-content:flex-end"><UiButton :variant="s.on ? 'outline' : 'primary'" :loading="busy" @click="toggle">{{ s.on ? $t('اقفلها') : $t('شغّلها') }}</UiButton></div>
      </template>
    </div>
  </section>
</template>
<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { UiButton, UiSkeleton, fmtRel, toast } from '../../ui';
import { api, errText } from '../../api';
import { t } from '../../i18n';
import '../trades.css';

/** Settings › «المبيعات على موبايلك» (the Windows program, the owner): today's summary to their UPLINKO account, on or off. */
const s = ref<any>(null); const busy = ref(false);
const why = (r: string | null) => (r === 'no_line' ? t('مفيش نت') : r === 'not_activated' ? t('البرنامج مش متفعّل بسيريال UPLINKO') : r?.startsWith('control_') ? t('UPLINKO مردّش') : t('مبعتتش'));
async function load() { try { s.value = await api.get('/api/v1/settings/sales-pulse'); } catch (e) { toast.error(errText(e)); } }
async function toggle() {
  busy.value = true;
  try { s.value = await api.put('/api/v1/settings/sales-pulse', { on: !s.value.on }); toast.success(s.value.on ? (s.value.sent?.ok ? t('اشتغلت، وأول ملخص وصل') : t('اشتغلت، وهتبعت أول ما يبقى فيه نت')) : t('اتقفلت')); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
onMounted(load);
</script>
<style>
.ns-state{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:12px 14px;border-radius:var(--r-2);background:var(--tile-2)}
.ns-state.on{background:color-mix(in srgb,var(--ok) 12%,var(--tile))}
.ns-dot{width:10px;height:10px;border-radius:50%;background:var(--ink-3)}
.ns-state.on .ns-dot{background:var(--ok);box-shadow:0 0 0 4px color-mix(in srgb,var(--ok) 25%,transparent)}
</style>
