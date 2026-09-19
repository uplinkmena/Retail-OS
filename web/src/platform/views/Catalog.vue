<template>
  <div class="stack lg">
    <PageHeader :title="$t('أنواع الأنشطة والخصائص')" :description="$t('محرك واحد لكل الأنشطة. كل نوع نشاط = مجموعة خصائص وأدوار وشكل افتراضي، والمتجر يعدّل عليها براحته.')" />
    <UiSkeleton v-if="!cat" :lines="10" />
    <template v-else>
      <div class="grid auto-2">
        <section v-for="tp in cat.templates" :key="tp.code" class="panel">
          <div class="panel-head"><div class="hstack"><span class="tpl-ico"><UiIcon :name="tp.icon" :size="18" /></span><h2>{{ tp.ar }}</h2></div><span class="caption t-3 mono ltr">{{ tp.code }}</span></div>
          <div class="panel-body stack sm-gap">
            <p class="sm t-2">{{ tp.desc }}</p>
            <span class="caption t-3">{{ $t('الشكل: «{0}» · الأدوار: {1}', [LOOK_NAMES[tp.look], tp.roles.length]) }}</span>
            <div class="row"><span v-for="k in tp.modules" :key="k" class="chip" :class="{ on: built.has(k) }">{{ names[k] }}</span></div>
          </div>
        </section>
      </div>
      <p class="caption t-3">{{ $t('الخصائص الملوّنة شغالة الآن، والباقي بيتفعّل تلقائيًا مع مراحل البناء.') }}</p>
    </template>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiIcon, UiSkeleton } from '../../ui';
import { api } from '../../api';
import { LOOK_NAMES } from '../../app/labels';
const cat = ref<any>(null);
const all = computed(() => (cat.value?.modules.groups || []).flatMap((g: any) => g.modules));
const names = computed<Record<string, string>>(() => Object.fromEntries(all.value.map((m: any) => [m.key, m.ar])));
const built = computed(() => new Set(all.value.filter((m: any) => m.available).map((m: any) => m.key)));
onMounted(async () => { cat.value = await api.get('/api/v1/platform/catalog'); });
</script>
