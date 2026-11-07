<template>
  <!-- «صفّر بيانات المحل»: after trying the program at a shop, everything tried goes and the shop starts from the beginning
       (src/modules/platform/reset-data.ts). The Windows program's owner only; a backup is taken first. -->
  <section class="panel">
    <div class="panel-head"><h2>{{ $t('تصفير بيانات {place}') }}</h2><span class="caption t-3">{{ $t('عشان {place} يبدأ من الأول بعد التجربة') }}</span></div>
    <div class="panel-body stack">
      <p>{{ $t('بيمسح كل اللي اتسجل وقت التجربة، و{place} يبدأ يضيف أصنافه وأرقامه من جديد. قبل ما يمسح بياخد نسخة احتياطية لوحده.') }}</p>
      <div class="rs-cols">
        <div class="rs-box rs-gone">
          <h3><UiIcon name="trash" :size="16" />{{ $t('اللي هيتمسح') }}</h3>
          <ul>
            <li>{{ $t('الأصناف والأسعار والباركود') }}</li>
            <li>{{ $t('المخزون وحركاته') }}</li>
            <li>{{ $t('المبيعات والفواتير والمرتجعات') }}</li>
            <li>{{ $t('{customers} والموردين وحساباتهم') }}</li>
            <li>{{ $t('الورديات والمصاريف والحجوزات والطلبات') }}</li>
            <li>{{ $t('الأرقام: الفواتير والأكواد ترجع تبدأ من ١') }}</li>
          </ul>
        </div>
        <div class="rs-box rs-stay">
          <h3><UiIcon name="shield" :size="16" />{{ $t('اللي هيفضل') }}</h3>
          <ul>
            <li>{{ $t('اسم {place} وشكله وإعداداته') }}</li>
            <li>{{ $t('الفروع والكاشيرات والمخازن') }}</li>
            <li>{{ $t('الموظفين وكلمات السر والصلاحيات') }}</li>
            <li>{{ $t('الترخيص والتفعيل') }}</li>
            <li>{{ $t('واتساب والأجهزة والطابعة') }}</li>
            <li>{{ $t('الضريبة والوحدات وأقسام النشاط الأساسية') }}</li>
          </ul>
        </div>
      </div>
      <div class="row"><UiButton variant="danger" icon="trash" @click="openIt">{{ $t('صفّر البيانات') }}</UiButton></div>
    </div>
  </section>

  <UiModal :open="open" :title="$t('تصفير بيانات {place}')" size="sm" :locked="busy" @close="open = false">
    <form class="stack" @submit.prevent="run">
      <UiAlert tone="warning">{{ $t('البيانات دي مش هترجع غير من النسخة الاحتياطية. اتأكد إن ده جهاز {place} الصح.') }}</UiAlert>
      <UiField :label="$t('كلمة سر المالك')" :error="pwErr"><UiInput v-model="password" type="password" autocomplete="current-password" :invalid="!!pwErr" /></UiField>
      <UiField :label="$t('اكتب كلمة «صفّر» عشان تأكد')" :error="wordErr"><UiInput v-model="word" autocomplete="off" :invalid="!!wordErr" /></UiField>
      <p v-if="busy" class="caption t-2" role="status">{{ $t('بناخد نسخة احتياطية الأول وبعدين بنمسح. متقفلش البرنامج.') }}</p>
      <UiAlert v-if="error" tone="danger">{{ error }}</UiAlert>
      <button type="submit" class="sr-only" tabindex="-1">{{ $t('صفّر دلوقتي') }}</button>
    </form>
    <template #footer>
      <UiButton :disabled="busy" @click="open = false">{{ $t('رجوع') }}</UiButton>
      <UiButton variant="danger" :loading="busy" :disabled="!password || !word.trim()" @click="run">{{ $t('صفّر دلوقتي') }}</UiButton>
    </template>
  </UiModal>
</template>
<script setup lang="ts">
import { ref } from 'vue';
import { UiAlert, UiButton, UiField, UiIcon, UiInput, UiModal, toast } from '../../ui';
import { api, errText } from '../../api';
import { t } from '../../i18n';

const open = ref(false), busy = ref(false);
const password = ref(''), word = ref(''), error = ref(''), pwErr = ref(''), wordErr = ref('');

function openIt() {
  password.value = ''; word.value = ''; error.value = ''; pwErr.value = ''; wordErr.value = '';
  open.value = true;
}

async function run() {
  if (busy.value || !password.value || !word.value.trim()) return;
  error.value = ''; pwErr.value = ''; wordErr.value = '';
  busy.value = true;
  try {
    const r: any = await api.post('/api/v1/settings/reset-data', { password: password.value, confirm: word.value });
    open.value = false;
    // the backup's name is Latin inside an Arabic sentence: isolated, so it reads as one piece
    toast.success(t('اتصفّرت البيانات. النسخة الاحتياطية اتحفظت باسم {0}', [`\u2068${r.backup}\u2069`]));
    // every screen holds what was just wiped: the system opens again from its first page
    setTimeout(() => location.assign('/'), 1500);
  } catch (e: any) {
    const code = e?.body?.error || e?.code;
    if (code === 'bad_password') pwErr.value = errText(e);
    else if (code === 'confirm_word') wordErr.value = errText(e);
    else error.value = errText(e);
  } finally { busy.value = false; }
}
</script>
<style>
.rs-cols{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:12px}
.rs-box{padding:12px 14px;border:1px solid var(--line);border-radius:var(--r-2);background:var(--tile-2)}
.rs-box h3{display:flex;align-items:center;gap:6px;margin:0 0 6px;font-size:var(--fs-md, 15px)}
.rs-box ul{margin:0;padding-inline-start:18px;display:flex;flex-direction:column;gap:4px}
.rs-gone h3{color:var(--danger)}
.rs-stay h3{color:var(--ok, var(--success))}
</style>
