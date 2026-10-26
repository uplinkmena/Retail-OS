<template>
  <div class="stack lg">
    <PageHeader :title="$t('حسابي')" :description="$t('بياناتك وكلمة المرور وطريقة عرض النظام على جهازك.')" />
    <UiAlert v-if="forced" tone="warning" :title="$t('غيّر كلمة المرور المؤقتة')">{{ $t('كلمة المرور الحالية مؤقتة. اختار كلمة مرور جديدة عشان تكمل استخدام النظام.') }}</UiAlert>
    <div class="grid auto-2">
      <section class="panel">
        <div class="panel-head"><h2>{{ $t('تغيير كلمة المرور') }}</h2></div>
        <form class="panel-body stack" @submit.prevent="save" novalidate>
          <UiField :label="$t('كلمة المرور الحالية')" v-slot="f"><UiInput :id="f.id" v-model="pw.current" type="password" autocomplete="current-password" /></UiField>
          <UiField :label="$t('كلمة المرور الجديدة')" :hint="$t('8 حروف على الأقل. استخدم جملة سهلة تفتكرها وصعبة على غيرك.')" :error="tooShort ? $t('كلمة المرور قصيرة') : ''" v-slot="f"><UiInput :id="f.id" v-model="pw.next" type="password" autocomplete="new-password" :invalid="f.invalid" /></UiField>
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
import { me, loadMe } from '../session';
import { theme, applyTheme, Mode } from '../../theme';
import { t } from '../../i18n';

const route = useRoute(); const router = useRouter();
const forced = computed(() => route.query.force === '1' || me.value?.user.must_change_password);
const pw = reactive({ current: '', next: '', confirm: '' });
const busy = ref(false); const err = ref('');
const tooShort = computed(() => !!pw.next && pw.next.length < 8);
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
</script>
