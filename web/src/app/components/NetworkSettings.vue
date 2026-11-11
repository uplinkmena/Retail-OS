<template>
  <section class="panel">
    <div class="panel-head"><h2>{{ $t('الشبكة: أكتر من جهاز') }}</h2></div>
    <div class="panel-body stack">
      <p class="sm t-2" style="margin:0">{{ $t('افتح البرنامج لأجهزة المحل اللي على نفس الواي فاي أو الكابل: كاشير تاني، تابلت، موبايلك، شاشة الأسعار، وموبايل المحافظ. كل جهاز يفتح الرابط في المتصفح ويدخل بحساب موظف، وكلهم شغالين على نفس البيانات في نفس اللحظة.') }}</p>
      <UiSkeleton v-if="!n" :lines="3" />
      <template v-else>
        <div class="ns-state" :class="{ on: n.lan }">
          <span class="ns-dot" aria-hidden="true"></span>
          <strong>{{ n.lan ? $t('البرنامج مفتوح على شبكة المحل') : $t('البرنامج شغال على الجهاز ده بس') }}</strong>
        </div>
        <template v-if="n.lan && url">
          <div class="ws-link">
            <img :src="`/api/v1/qr?text=${encodeURIComponent(url)}`" :alt="$t('كود الرابط')" width="140" height="140" />
            <div class="stack" style="gap:8px;min-width:0">
              <span class="sm t-2">{{ $t('على أي جهاز تاني في المحل افتح:') }}</span>
              <code class="ws-code" dir="ltr">{{ url }}</code>
              <span v-if="n.addresses.length > 1" class="caption t-3" dir="ltr">{{ n.addresses.slice(1).map((a: string) => `http://${a}:${n.port}`).join('  ') }}</span>
            </div>
          </div>
          <ul class="ns-tips">
            <li>{{ $t('كاشير تاني: افتح الرابط في Chrome أو Edge، وادخل بحساب الكاشير، واختار الخزنة بتاعته من شاشة الكاشير.') }}</li>
            <li>{{ $t('لو الجهاز ده اتقفل، الأجهزة التانية بتستنى لحد ما يفتح. خليه هو الجهاز الأساسي اللي بيفضل شغال.') }}</li>
            <li>{{ $t('عشان الرابط ميتغيّرش، خلّي الراوتر يدي الجهاز ده نفس العنوان دايماً (Static / DHCP reservation).') }}</li>
          </ul>
        </template>
        <UiAlert v-if="n.lan && !url" tone="warning">{{ $t('الجهاز ده مش متوصل بشبكة دلوقتي. وصّله بالواي فاي أو الكابل.') }}</UiAlert>
        <div class="row" style="justify-content:flex-end;gap:8px">
          <UiButton :variant="n.lan ? 'outline' : 'primary'" :icon="n.lan ? 'lock' : 'wifi'" :loading="busy" @click="toggle">{{ n.lan ? $t('اقفله على الجهاز ده بس') : $t('افتحه على شبكة المحل') }}</UiButton>
        </div>
      </template>
    </div>
  </section>
</template>
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { UiAlert, UiButton, UiSkeleton, confirm, toast } from '../../ui';
import { api, errText } from '../../api';
import { t } from '../../i18n';

/** Settings › «الشبكة» (the Windows program): open the server to the shop's network for more tills, or close it to this PC. */
const n = ref<any>(null); const busy = ref(false);
const url = computed(() => n.value?.lan_url || (n.value?.addresses?.[0] ? `http://${n.value.addresses[0]}:${n.value.port}` : ''));
async function load() { try { n.value = await api.get('/api/v1/network'); } catch (e) { toast.error(errText(e)); } }
async function toggle() {
  const on = !n.value.lan;
  if (!(await confirm({ title: on ? t('تفتح البرنامج على شبكة المحل؟') : t('تقفل البرنامج على الجهاز ده بس؟'), message: on ? t('الأجهزة اللي على نفس الشبكة هتقدر تفتحه بحساب موظف. البرنامج هيعيد تشغيل نفسه في ثواني.') : t('الأجهزة التانية هتفصل. البرنامج هيعيد تشغيل نفسه في ثواني.'), confirmLabel: on ? t('افتحه') : t('اقفله') }))) return;
  busy.value = true;
  try {
    const r = await api.put('/api/v1/settings/network', { lan: on });
    if (r.firewall?.startsWith('failed')) toast.error(t('الويندوز مرضيش يفتح البورت في الجدار الناري. افتحه من «Windows Defender Firewall».'));
    toast.success(r.restarting ? t('البرنامج بيعيد تشغيل نفسه، استنى ثواني…') : t('اتحفظ'));
    if (r.restarting) { await new Promise((ok) => setTimeout(ok, 9000)); }
    await load();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
onMounted(load);
</script>
<style>
.ns-state{display:flex;align-items:center;gap:10px;padding:12px 14px;border-radius:var(--r-2);background:var(--tile-2)}
.ns-state.on{background:color-mix(in srgb,var(--ok) 12%,var(--tile))}
.ns-dot{width:10px;height:10px;border-radius:50%;background:var(--ink-3)}
.ns-state.on .ns-dot{background:var(--ok);box-shadow:0 0 0 4px color-mix(in srgb,var(--ok) 25%,transparent)}
.ns-tips{margin:0;padding-inline-start:20px;display:flex;flex-direction:column;gap:6px;font-size:var(--fs-sm);line-height:1.7;color:var(--ink-2)}
.ws-link{display:flex;gap:16px;align-items:center;flex-wrap:wrap;padding:12px;border:1px solid var(--line);border-radius:var(--r-2);background:var(--tile-2)}
.ws-link img{background:#fff;border-radius:6px;padding:6px;flex:none}
.ws-code{display:block;font-family:var(--mono, monospace);font-size:14px;word-break:break-all;background:var(--tile);border:1px solid var(--line);border-radius:6px;padding:6px 8px}
</style>
