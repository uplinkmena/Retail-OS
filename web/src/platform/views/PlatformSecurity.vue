<template>
  <div class="stack lg">
    <header class="stack sm-gap">
      <h1>{{ $t('الأمان والتحقق بخطوتين') }}</h1>
      <p class="t-2 sm">{{ $t('مع كلمة المرور، بيتطلب كود من تطبيق على موبايلك. من الإنترنت، لوحة المنصة مابتفتحش من غيره.') }}</p>
    </header>

    <UiSkeleton v-if="!d" :lines="4" />
    <template v-else>
      <!-- the recovery codes, shown once -->
      <UiAlert v-if="codes.length" tone="warning" :title="$t('أكواد الطوارئ — بتظهر مرة واحدة بس')">
        <div class="stack">
          <span class="sm">{{ $t('لو الموبايل ضاع، كل كود منهم بيدخّلك مرة واحدة مكان كود التطبيق. اكتبهم أو اطبعهم وخليهم في مكان أمين.') }}</span>
          <div class="ps-codes mono ltr"><span v-for="c in codes" :key="c">{{ c }}</span></div>
          <div class="row" style="gap:8px">
            <UiButton size="sm" icon="copy" @click="copyCodes">{{ $t('انسخ') }}</UiButton>
            <UiButton size="sm" variant="ghost" @click="codes = []">{{ $t('خلاص كتبتهم') }}</UiButton>
          </div>
        </div>
      </UiAlert>

      <section class="panel">
        <div class="panel-head"><h2>{{ $t('التحقق بخطوتين') }}</h2>
          <UiBadge :tone="d.enabled ? 'success' : 'warning'" dot>{{ d.enabled ? $t('شغال') : $t('مقفول') }}</UiBadge></div>
        <div class="panel-body stack">
          <!-- on -->
          <template v-if="d.enabled">
            <p class="sm" style="margin:0">{{ $t('شغال من {0}. باقي {1} من أكواد الطوارئ.', [fmtDate(d.enabled_at, true), d.recovery_left]) }}</p>
            <div class="row" style="gap:8px;flex-wrap:wrap">
              <UiButton icon="refresh" @click="mode = 'renew'">{{ $t('أكواد طوارئ جديدة') }}</UiButton>
              <UiButton v-if="!d.internet" variant="ghost" icon="ban" @click="mode = 'off'">{{ $t('اقفل التحقق بخطوتين') }}</UiButton>
            </div>
            <div v-if="mode === 'renew'" class="stack ps-box">
              <span class="sm t-2">{{ $t('الأكواد القديمة هتبطل. اكتب الكود اللي ظاهر في التطبيق:') }}</span>
              <UiInput v-model="code" mono dir="ltr" inputmode="numeric" placeholder="123456" style="max-width:200px" :aria-label="$t('الكود')" @enter="renew" />
              <div class="row" style="gap:8px"><UiButton variant="primary" :loading="busy" :disabled="code.length < 6" @click="renew">{{ $t('طلّع أكواد جديدة') }}</UiButton><UiButton variant="ghost" @click="mode = ''">{{ $t('إلغاء') }}</UiButton></div>
            </div>
            <div v-if="mode === 'off'" class="stack ps-box">
              <UiAlert tone="warning">{{ $t('بعد ما تقفله، لوحة المنصة مش هتفتح من الإنترنت لحد ما تشغّله تاني.') }}</UiAlert>
              <UiField :label="$t('كلمة المرور')" v-slot="f"><UiInput :id="f.id" v-model="password" type="password" autocomplete="current-password" /></UiField>
              <UiField :label="$t('كود التطبيق أو كود طوارئ')" v-slot="f"><UiInput :id="f.id" v-model="code" mono dir="ltr" style="max-width:220px" /></UiField>
              <div class="row" style="gap:8px"><UiButton variant="danger" :loading="busy" :disabled="!password || code.length < 6" @click="turnOff">{{ $t('اقفل') }}</UiButton><UiButton variant="ghost" @click="mode = ''">{{ $t('إلغاء') }}</UiButton></div>
            </div>
          </template>

          <!-- off: three steps -->
          <template v-else>
            <ol v-if="!setup" class="ps-steps">
              <li>{{ $t('نزّل على موبايلك Google Authenticator أو Microsoft Authenticator.') }}</li>
              <li>{{ $t('اكتب كلمة المرور واضغط «ابدأ» — هيظهر كود QR.') }}</li>
              <li>{{ $t('صوّر الكود من التطبيق، واكتب الـ 6 أرقام اللي هتظهر.') }}</li>
            </ol>
            <template v-if="!setup">
              <UiField :label="$t('كلمة المرور')" v-slot="f"><UiInput :id="f.id" v-model="password" type="password" autocomplete="current-password" style="max-width:320px" @enter="start" /></UiField>
              <div><UiButton variant="primary" icon="shield" :loading="busy" :disabled="!password" @click="start">{{ $t('ابدأ') }}</UiButton></div>
            </template>
            <div v-else class="ps-setup">
              <div class="ps-qr" v-html="setup.qr"></div>
              <div class="stack">
                <span class="sm">{{ $t('صوّر الكود ده من تطبيق التحقق.') }}</span>
                <span class="caption t-3">{{ $t('مش عارف تصوّر؟ في التطبيق اختار «إدخال مفتاح» واكتب:') }}</span>
                <code class="ps-secret mono ltr">{{ grouped }}</code>
                <UiField :label="$t('الكود اللي ظاهر في التطبيق')" v-slot="f"><UiInput :id="f.id" v-model="code" mono dir="ltr" inputmode="numeric" placeholder="123456" style="max-width:200px" @enter="enable" /></UiField>
                <div class="row" style="gap:8px"><UiButton variant="primary" icon="check" :loading="busy" :disabled="code.length < 6" @click="enable">{{ $t('شغّل') }}</UiButton><UiButton variant="ghost" @click="setup = null; code = ''">{{ $t('إلغاء') }}</UiButton></div>
              </div>
            </div>
          </template>
        </div>
      </section>

      <UiAlert v-if="!d.enabled" tone="info">{{ $t('لوحة المنصة مفتوحة على الإنترنت بس للحسابات اللي التحقق بخطوتين شغال عليها. شغّله من هنا (وإنت على شبكة المكتب أو Tailscale) وبعدها تقدر تدخل من أي مكان.') }}</UiAlert>
    </template>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { UiAlert, UiBadge, UiButton, UiField, UiInput, UiSkeleton, fmtDate, toast } from '../../ui';
import { api, errText } from '../../api';
import { t } from '../../i18n';

/** Two-step sign-in for the platform console: switch it on with a QR and a first code, keep the recovery codes. */
const d = ref<any>(null); const busy = ref(false); const mode = ref('');
const password = ref(''); const code = ref(''); const setup = ref<any>(null); const codes = ref<string[]>([]);
const grouped = computed(() => (setup.value?.secret || '').replace(/(.{4})/g, '$1 ').trim());
async function load() { try { d.value = await api.get('/api/v1/platform/auth/2fa'); } catch (e) { toast.error(errText(e)); } }
async function start() {
  busy.value = true;
  try { setup.value = await api.post('/api/v1/platform/auth/2fa/setup', { password: password.value }); password.value = ''; code.value = ''; } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
async function enable() {
  busy.value = true;
  try { const r = await api.post('/api/v1/platform/auth/2fa/enable', { code: code.value }); codes.value = r.recovery_codes; setup.value = null; code.value = ''; toast.success(t('التحقق بخطوتين اشتغل')); await load(); }
  catch (e) { toast.error(errText(e)); code.value = ''; } finally { busy.value = false; }
}
async function renew() {
  busy.value = true;
  try { const r = await api.post('/api/v1/platform/auth/2fa/recovery', { code: code.value }); codes.value = r.recovery_codes; mode.value = ''; code.value = ''; await load(); }
  catch (e) { toast.error(errText(e)); code.value = ''; } finally { busy.value = false; }
}
async function turnOff() {
  busy.value = true;
  try { await api.post('/api/v1/platform/auth/2fa/disable', { password: password.value, code: code.value }); mode.value = ''; password.value = ''; code.value = ''; toast.success(t('اتقفل')); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
async function copyCodes() { try { await navigator.clipboard.writeText(codes.value.join('\n')); toast.success(t('اتنسخ')); } catch { /* the codes are on screen */ } }
onMounted(load);
</script>
<style>
.ps-codes{display:grid;grid-template-columns:repeat(2,max-content);gap:6px 24px;font-size:16px;letter-spacing:.06em}
.ps-steps{margin:0;padding-inline-start:20px;display:flex;flex-direction:column;gap:6px;font-size:var(--fs-sm)}
.ps-setup{display:flex;gap:24px;align-items:flex-start;flex-wrap:wrap}
.ps-qr{width:200px;height:200px;padding:10px;background:#fff;border-radius:var(--r-2);flex:none}
.ps-qr svg{width:100%;height:100%;display:block}
.ps-secret{padding:8px 12px;border-radius:var(--r-2);background:var(--tile-2);font-size:15px;letter-spacing:.08em;word-break:break-all}
.ps-box{padding:14px;border-radius:var(--r-2);background:var(--tile-2)}
</style>
