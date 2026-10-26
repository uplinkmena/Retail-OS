<template>
  <div class="stack lg">
    <header class="stack sm-gap">
      <h1>{{ $t('التجارب المجانية') }}</h1>
      <p class="t-2 sm">{{ $t('UPLINKO Control بيفتح التجربة بعد موافقة ابراهيم، والنظام هنا بيعمل النشاط ويبعت للعميل لينك الدخول من واتساب UPLINKO. التجربة اللي تخلص بتتقفل لوحدها لحد ما الترخيص يتمد.') }}</p>
    </header>
    <UiSkeleton v-if="!d" :lines="6" />
    <template v-else>
      <UiAlert v-if="!d.configured" tone="warning" :title="$t('Control لسه مايقدرش يفتح تجارب هنا')">{{ $t('السر المشترك مش موجود على السيرفر. بيتحط من الملف وقت النشر.') }}</UiAlert>
      <UiAlert v-else-if="!d.settings.has_wa_key" tone="warning" :title="$t('رسايل التجارب مش هتتبعت')">{{ $t('حط مفتاح واتساب UPLINKO تحت — من غيره العميل مش هيوصله لينك الدخول ولا التذكير.') }}</UiAlert>

      <section class="panel">
        <div class="panel-head"><h2>{{ $t('واتساب UPLINKO للتجارب') }}</h2><UiBadge :tone="d.settings.has_wa_key ? 'success' : 'warning'" dot>{{ d.settings.has_wa_key ? $t('متوصل') : $t('مش متوصل') }}</UiBadge></div>
        <div class="panel-body stack">
          <div class="form-grid">
            <UiField :label="$t('مفتاح UPLINK WA')" :hint="d.settings.has_wa_key ? $t('فيه مفتاح محفوظ — سيبه فاضي عشان يفضل') : $t('مفتاح عميل UPLINKO نفسه في UPLINK WA')" v-slot="x">
              <UiInput :id="x.id" v-model="f.key" type="password" autocomplete="off" :placeholder="d.settings.has_wa_key ? '••••••••' : ''" :disabled="!owner" />
            </UiField>
            <UiField :label="$t('رقم الاشتراك')" :hint="$t('زرار «اشترك» بيفتح واتساب على الرقم ده')" v-slot="x"><UiInput :id="x.id" v-model="f.subscribe_phone" type="tel" dir="ltr" placeholder="+2010…" :disabled="!owner" /></UiField>
            <UiField :label="$t('لينك الدخول يشتغل كام يوم')" v-slot="x"><UiInput :id="x.id" v-model="f.link_days" type="number" dir="ltr" :disabled="!owner" /></UiField>
            <UiField :label="$t('التذكير قبل النهاية بكام يوم')" v-slot="x"><UiInput :id="x.id" v-model="f.remind_days" type="number" dir="ltr" :disabled="!owner" /></UiField>
          </div>
          <div v-if="owner" class="row" style="gap:8px;flex-wrap:wrap">
            <UiButton variant="primary" icon="check" :loading="busy === 'save'" @click="save">{{ $t('حفظ') }}</UiButton>
            <span class="grow"></span>
            <UiInput v-model="testPhone" type="tel" dir="ltr" :placeholder="$t('رقم للتجربة')" :aria-label="$t('رقم للتجربة')" style="max-width:200px" />
            <UiButton variant="outline" icon="send" :disabled="!d.settings.has_wa_key || testPhone.trim().length < 8" :loading="busy === 'test'" @click="test">{{ $t('ابعت رسالة تجربة') }}</UiButton>
          </div>
        </div>
      </section>

      <section class="panel">
        <div class="panel-head"><h2>{{ $t('التجارب اللي اتفتحت') }}</h2><span class="caption t-3">{{ d.items.length }}</span></div>
        <UiEmpty v-if="!d.items.length" icon="store" :title="$t('لسه مفيش تجارب')" :text="$t('أول ما ابراهيم يوافق على طلب في UPLINKO Control، التجربة بتظهر هنا.')" />
        <UiTable v-else :columns="cols" :rows="d.items" row-key="request_id">
          <template #cell-name="{ row }"><span class="stack" style="gap:0"><strong class="sm">{{ row.name || '—' }}</strong><span class="caption t-3 ltr">{{ row.request_id }}<template v-if="row.slug"> · {{ row.slug }}</template></span></span></template>
          <template #cell-business_type="{ row }">{{ typeName(row.business_type) }}</template>
          <template #cell-status="{ row }">
            <UiBadge :tone="row.status === 'ok' ? (row.mode === 'suspended' ? 'danger' : 'success') : row.status === 'failed' ? 'danger' : 'warning'" dot>
              {{ row.status === 'failed' ? $t('فشل') : row.status !== 'ok' ? $t('بيتفتح') : row.mode === 'suspended' ? $t('خلصت واتقفلت') : $t('شغالة') }}</UiBadge>
            <span v-if="row.error" class="caption t-bad" style="display:block">{{ row.error }}</span>
          </template>
          <template #cell-expires_at="{ row }">{{ row.expires_at ? stamp(row.expires_at) : '—' }}</template>
          <template #cell-welcome_sent_at="{ row }">{{ row.welcome_sent_at ? $t('اتبعت') : $t('لأ') }}</template>
        </UiTable>
      </section>
    </template>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { UiAlert, UiBadge, UiButton, UiEmpty, UiField, UiInput, UiSkeleton, UiTable, toast } from '../../ui';
import { api, errText } from '../../api';
import { platformMe } from '../session';
import { t } from '../../i18n';

/** Free trials, from the platform's side: the WhatsApp they are welcomed and reminded from, and every one opened so far. */
const d = ref<any>(null); const busy = ref(''); const testPhone = ref('');
const owner = computed(() => platformMe.value?.role === 'owner');
const f = reactive<any>({ key: '', subscribe_phone: '', link_days: '7', remind_days: '3' });
const cols = computed(() => [{ key: 'name', label: t('النشاط') }, { key: 'business_type', label: t('النوع') }, { key: 'status', label: t('الحالة') },
  { key: 'expires_at', label: t('بتخلص') }, { key: 'welcome_sent_at', label: t('رسالة الترحيب'), width: '110px' }]);
const typeName = (code: string) => d.value?.types.find((x: any) => x.template === code)?.ar || code;
const stamp = (s: string) => new Date(s).toLocaleString('ar-EG', { timeZone: 'Africa/Cairo', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
async function load() {
  try { d.value = await api.get('/api/v1/platform/trials'); Object.assign(f, { key: '', subscribe_phone: d.value.settings.subscribe_phone || '', link_days: String(d.value.settings.link_days), remind_days: String(d.value.settings.remind_days) }); }
  catch (e) { toast.error(errText(e)); }
}
async function save() {
  busy.value = 'save';
  try { await api.put('/api/v1/platform/trials/settings', { wa_api_key: f.key ? f.key : null, subscribe_phone: f.subscribe_phone.trim(), link_days: Number(f.link_days) || 7, remind_days: Number(f.remind_days) || 3 }); toast.success(t('اتحفظ')); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function test() {
  busy.value = 'test';
  try { const r = await api.post('/api/v1/platform/trials/test', { phone: testPhone.value.trim() }); if (r.ok) toast.success(t('اتبعتت — شوف الواتساب')); else toast.error(t('ماتبعتتش: {0}', [r.error || '—'])); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
onMounted(load);
</script>
