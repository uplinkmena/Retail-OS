<template>
  <div class="stack lg">
    <PageHeader :title="$t('حسابي')" :description="$t('بياناتك وكلمة المرور وطريقة عرض النظام على جهازك.')" />
    <UiAlert v-if="forced" tone="warning" :title="$t('غيّر كلمة المرور المؤقتة')">{{ $t('كلمة المرور الحالية مؤقتة. اختار كلمة مرور جديدة عشان تكمل استخدام النظام.') }}</UiAlert>
    <div class="grid auto-2">
      <section class="panel">
        <div class="panel-head"><h2>{{ $t('تغيير كلمة المرور') }}</h2></div>
        <form class="panel-body stack" @submit.prevent="save" novalidate>
          <UiField :label="$t('كلمة المرور الحالية')" v-slot="f"><UiInput :id="f.id" v-model="pw.current" type="password" autocomplete="current-password" /></UiField>
          <UiField :label="$t('كلمة المرور الجديدة')" :hint="passwordMin > 1 ? $t('8 حروف على الأقل. استخدم جملة سهلة تفتكرها وصعبة على غيرك.') : $t('أي كلمة سر تفتكرها: أرقام أو حروف أو الاتنين')" :error="tooShort ? $t('كلمة المرور قصيرة') : ''" v-slot="f"><UiInput :id="f.id" v-model="pw.next" type="password" autocomplete="new-password" :invalid="f.invalid" /></UiField>
          <UiField :label="$t('تأكيد كلمة المرور الجديدة')" :error="mismatch ? $t('التأكيد لا يطابق كلمة المرور الجديدة') : ''" v-slot="f"><UiInput :id="f.id" v-model="pw.confirm" type="password" autocomplete="new-password" :invalid="f.invalid" @enter="save" /></UiField>
          <UiAlert v-if="err" tone="danger">{{ err }}</UiAlert>
          <div class="row"><UiButton type="submit" variant="primary" :loading="busy" :disabled="!pw.current || !pw.next || tooShort || mismatch">{{ $t('حفظ كلمة المرور') }}</UiButton></div>
          <p class="caption t-3">{{ $t('بعد التغيير هيتم تسجيل خروجك من أي جهاز تاني.') }}</p>
        </form>
      </section>
      <section class="panel">
        <div class="panel-head"><h2>{{ $t('بياناتي') }}</h2></div>
        <div class="panel-body stack">
          <dl class="kv">
            <dt>{{ $t('الاسم') }}</dt><dd>{{ me?.user.name }}</dd>
            <dt>{{ $t('اسم المستخدم') }}</dt><dd class="mono ltr">{{ me?.user.username }}</dd>
            <dt>{{ $t('{place}') }}</dt><dd>{{ me?.tenant.name }} <span class="caption t-3 mono ltr">({{ me?.tenant.slug }})</span></dd>
            <dt>{{ $t('الأدوار') }}</dt><dd><span class="row"><UiBadge v-for="r in me?.user.roles" :key="r.id" tone="primary">{{ r.name }}</UiBadge></span></dd>
            <dt>{{ $t('الفروع') }}</dt><dd>{{ me?.user.all_branches ? $t('كل الفروع') : (me?.branches || []).map((b: any) => b.name).join('، ') }}</dd>
          </dl>
          <div class="stack sm-gap">
            <span class="label">{{ $t('شكل النظام عندي') }}</span>
            <span class="caption t-3">{{ $t('بيتغيّر عندك انت بس، ومعاك على أي جهاز تدخل منه. الموظفين التانيين بيشوفوا شكل المحل.') }}</span>
            <div class="acc-looks" role="radiogroup" :aria-label="$t('شكل النظام عندي')">
              <button type="button" role="radio" class="pick acc-look" :class="{ on: !myLook }" :aria-checked="!myLook" @click="setLook(null)">
                <DecorSwatch v-if="storeLook === 'nashat'" :decor="storeDecor" />
                <span v-else class="look-prev" :class="'lp-' + storeLook" aria-hidden="true"><i></i><i></i><i></i><b></b></span>
                <strong class="sm">{{ $t('زي المحل') }}</strong><span class="caption t-3">{{ lookName(storeLook) }}</span>
              </button>
              <button v-for="k in lookKeys" :key="k" type="button" role="radio" class="pick acc-look" :class="{ on: myLook === k }" :aria-checked="myLook === k" @click="setLook(k)">
                <DecorSwatch v-if="k === 'nashat'" :decor="storeDecor" />
                <span v-else class="look-prev" :class="'lp-' + k" aria-hidden="true"><i></i><i></i><i></i><b></b></span>
                <strong class="sm">{{ lookName(k) }}</strong>
              </button>
            </div>
          </div>
          <div class="stack sm-gap">
            <span class="label">{{ $t('وضع العرض على هذا الجهاز') }}</span>
            <div class="row" role="radiogroup" :aria-label="$t('وضع العرض')">
              <button v-for="m in modes" :key="m.key" type="button" role="radio" class="chip" :class="{ on: theme.mode === m.key }" :aria-checked="theme.mode === m.key" @click="setMode(m.key)"><UiIcon :name="m.icon" :size="14" />{{ m.label }}</button>
            </div>
          </div>
        </div>
      </section>
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiField, UiInput, UiButton, UiAlert, UiBadge, UiIcon, toast } from '../../ui';
import { api, errText } from '../../api';
import { me, loadMe, applyMine, passwordMin } from '../session';
import { theme, applyTheme, Mode, Look, LOOK_NAMES } from '../../theme';
import DecorSwatch from '../../ui/decor/DecorSwatch.vue';
import { decorFor } from '../../ui/decor/decors';
import { t, locale } from '../../i18n';

const route = useRoute(); const router = useRouter();
const forced = computed(() => route.query.force === '1' || me.value?.user.must_change_password);
const pw = reactive({ current: '', next: '', confirm: '' });
const busy = ref(false); const err = ref('');
const tooShort = computed(() => !!pw.next && pw.next.length < passwordMin.value);
const mismatch = computed(() => !!pw.confirm && pw.confirm !== pw.next);
const modes = computed(() => [{ key: 'light' as Mode, label: t('فاتح'), icon: 'sun' }, { key: 'dark' as Mode, label: t('داكن'), icon: 'moon' }, { key: 'auto' as Mode, label: t('حسب الجهاز'), icon: 'refresh' }]);
async function save() {
  if (tooShort.value || mismatch.value || !pw.confirm) { err.value = !pw.confirm ? t('اكتب تأكيد كلمة المرور') : ''; return; }
  err.value = ''; busy.value = true;
  try {
    await api.post('/api/v1/auth/password', { current: pw.current, next: pw.next });
    toast.success(t('تم تغيير كلمة المرور'));
    pw.current = pw.next = pw.confirm = '';
    const wasForced = forced.value;
    await loadMe();
    if (wasForced) router.replace('/');
  } catch (e) { err.value = errText(e); } finally { busy.value = false; }
}
function setMode(m: Mode) { applyTheme({ mode: m }); api.put('/api/v1/me/preferences', { mode: m }).catch(() => undefined); }

/* this staff member's own look over the store's: shown at once, kept with their account */
const lookKeys = Object.keys(LOOK_NAMES) as Look[];
const storeLook = computed<Look>(() => (me.value?.tenant.branding?.look || 'pro') as Look);
/** «شكل نشاطك» shows the store's decor */
const storeDecor = computed(() => decorFor(me.value?.tenant.template, me.value?.tenant.branding?.decor));
const myLook = computed<Look | null>(() => (me.value?.user.preferences?.look as Look) || null);
const lookName = (k: Look) => (locale.value === 'en' ? LOOK_NAMES[k]?.en : LOOK_NAMES[k]?.ar) || k;
async function setLook(k: Look | null) {
  if (!me.value) return;
  me.value.user.preferences = { ...(me.value.user.preferences || {}), look: k };
  applyMine();
  try { await api.put('/api/v1/me/preferences', { look: k }); toast.success(k ? t('شكلك بقى «{0}»', [lookName(k)]) : t('رجعت لشكل المحل')); }
  catch (e) { toast.error(errText(e)); }
}
</script>
<style>
.acc-looks{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px}
.acc-look{padding:10px;gap:6px}
.acc-look :is(.look-prev,.decor-sw){height:64px}
</style>
