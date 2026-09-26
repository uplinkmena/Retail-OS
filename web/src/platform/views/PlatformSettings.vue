<template>
  <div class="stack lg">
    <header class="stack sm-gap">
      <h1>{{ $t('إعدادات المنصة') }}</h1>
      <p class="t-2 sm">{{ $t('حاجات بتخص النظام كله، مش متجر بعينه.') }}</p>
    </header>

    <section class="panel">
      <div class="panel-head"><h2>{{ $t('العنوان العام') }}</h2></div>
      <div class="panel-body stack">
        <UiAlert tone="info">
          {{ $t('ده العنوان اللي أي حد بره المحل بيفتح منه: لينك طلب الشراء اللي بيروح للمورد، صفحة الحجز والسلة الأسبوعية بتاعت العميل، وعنوان الـwebhook بتاع الواتساب. سيبه فاضي عشان ياخد عنوان السيرفر زي ما هو متظبط في التشغيل.') }}
        </UiAlert>
        <UiField :label="$t('الدومين أو العنوان')" :hint="$t('مثال: https://retail.example.com — من غير / في الآخر.')" v-slot="x">
          <UiInput :id="x.id" v-model="url" mono dir="ltr" placeholder="https://" />
        </UiField>
        <dl class="kv">
          <dt>{{ $t('عنوان التشغيل (PUBLIC_URL)') }}</dt><dd class="mono ltr">{{ data?.fallback || '—' }}</dd>
          <dt>{{ $t('الشغّال دلوقتي') }}</dt><dd class="mono ltr">{{ data?.effective || '—' }}</dd>
        </dl>
        <UiAlert v-if="preview" tone="neutral" :title="$t('اللينكات هتبقى كده')">
          <div class="stack sm-gap">
            <span class="mono ltr caption">{{ preview }}/po/&lt;key&gt;</span>
            <span class="mono ltr caption">{{ preview }}/s/&lt;slug&gt;/book</span>
            <span class="mono ltr caption">{{ preview }}/api/v1/wa/webhook/&lt;store&gt;</span>
          </div>
        </UiAlert>
        <div class="row">
          <UiButton variant="primary" :loading="busy" @click="save">{{ $t('حفظ') }}</UiButton>
          <UiButton v-if="url" variant="ghost" @click="url = ''">{{ $t('رجّعه للأصلي') }}</UiButton>
        </div>
        <p class="caption t-3">{{ $t('اللينكات اللي اتبعتت قبل كده مش بتتغير — العنوان الجديد بيتطبق على اللي جاي.') }}</p>
      </div>
    </section>
  </div>
</template>
<script setup lang="ts">
import { computed, ref } from 'vue';
import { UiAlert, UiButton, UiField, UiInput, toast } from '../../ui';
import { api, errText } from '../../api';
import { t } from '../../i18n';

const data = ref<any>(null); const url = ref(''); const busy = ref(false);
const preview = computed(() => (url.value || data.value?.fallback || '').replace(/\/+$/, ''));

async function load() {
  try { data.value = await api.get('/api/v1/platform/settings/public-url'); url.value = data.value.url || ''; }
  catch (e) { toast.error(errText(e)); }
}
async function save() {
  busy.value = true;
  try { data.value = await api.put('/api/v1/platform/settings/public-url', { url: url.value.trim() }); url.value = data.value.url || ''; toast.success(t('اتحفظ')); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
load();
</script>
