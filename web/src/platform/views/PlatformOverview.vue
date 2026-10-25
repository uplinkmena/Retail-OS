<template>
  <div class="stack lg">
    <PageHeader :title="$t('نظرة عامة')" :description="$t('كل المتاجر على UPLINKO Retail OS.')">
      <template #actions><UiButton variant="primary" icon="plus" to="/platform/stores/new">{{ $t('متجر جديد') }}</UiButton></template>
    </PageHeader>
    <UiAlert v-if="platformMe && !platformMe.two_step && platformMe.role !== 'support'" tone="warning" :title="$t('التحقق بخطوتين مقفول')">
      {{ $t('شغّله عشان تقدر تفتح لوحة المنصة من الإنترنت.') }} <router-link to="/platform/security">{{ $t('شغّله دلوقتي') }}</router-link>
    </UiAlert>
    <UiError v-if="error" @retry="load" />
    <div class="grid auto-4">
      <UiStat :label="$t('كل المتاجر')" :value="d?.tenants.total" :loading="loading" to="/platform/stores" />
      <UiStat :label="$t('نشطة')" :value="d?.tenants.active" tone="success" :loading="loading" />
      <UiStat :label="$t('موقوفة')" :value="d?.tenants.suspended" :tone="d?.tenants.suspended ? 'danger' : 'neutral'" :loading="loading" />
      <UiStat :label="$t('جديدة آخر 30 يوم')" :value="d?.tenants.new_30d" :loading="loading" />
    </div>
    <div class="grid auto-2">
      <section class="panel">
        <div class="panel-head"><h2>{{ $t('آخر المتاجر') }}</h2><router-link to="/platform/stores" class="link-btn sm">{{ $t('الكل') }}</router-link></div>
        <div class="panel-body flush">
          <UiSkeleton v-if="loading" :lines="4" style="padding:18px" />
          <UiEmpty v-else-if="!d?.recent.length" icon="store" :title="$t('لسه مفيش متاجر')" :text="$t('ابدأ بأول متجر: اختار نوع النشاط والشكل وبيانات المالك.')"><UiButton variant="primary" icon="plus" to="/platform/stores/new">{{ $t('متجر جديد') }}</UiButton></UiEmpty>
          <router-link v-for="t in d?.recent" v-else :key="t.id" :to="`/platform/stores/${t.id}`" class="p-row"><span class="grow"><strong>{{ t.name }}</strong><span class="caption t-3 mono ltr" style="margin-inline-start:8px">{{ t.slug }}</span></span><UiStatus :status="t.status" /><span class="caption t-3">{{ fmtRel(t.created_at) }}</span></router-link>
        </div>
      </section>
      <section class="panel">
        <div class="panel-head"><h2>{{ $t('حسب نوع النشاط') }}</h2></div>
        <div class="panel-body stack sm-gap">
          <UiSkeleton v-if="loading" :lines="4" />
          <p v-else-if="!d?.by_template.length" class="sm t-3">—</p>
          <div v-for="x in d?.by_template" :key="x.code" class="bar-row"><span class="sm">{{ L(x) }}</span><span class="bar"><i :style="{ width: Math.round((x.n / max) * 100) + '%' }"></i></span><span class="num sm">{{ x.n }}</span></div>
        </div>
      </section>
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiAlert, UiStat, UiButton, UiSkeleton, UiEmpty, UiStatus, UiError, fmtRel } from '../../ui';
import { platformMe } from '../session';
import { api } from '../../api';
import { L } from '../../i18n';
const d = ref<any>(null); const loading = ref(true); const error = ref<any>(null);
const max = computed(() => Math.max(1, ...(d.value?.by_template || []).map((x: any) => x.n)));
async function load() { error.value = null; try { d.value = await api.get('/api/v1/platform/overview'); } catch (e) { error.value = e; } finally { loading.value = false; } }
onMounted(load);
</script>
<style>
.bar-row{display:grid;grid-template-columns:minmax(120px,160px) 1fr 36px;gap:12px;align-items:center}
.bar{height:8px;border-radius:4px;background:var(--tile-3);overflow:hidden}
.bar i{display:block;height:100%;background:var(--brand);border-radius:4px}
</style>
