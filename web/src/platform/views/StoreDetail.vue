<template>
  <div class="stack lg">
    <UiError v-if="error" @retry="load" />
    <UiSkeleton v-else-if="!d" :lines="10" />
    <template v-else>
      <PageHeader :title="d.tenant.name" :description="`${d.tenant.code} · ${d.tenant.template_name} · ${d.tenant.slug}`">
        <template #status><UiStatus :status="d.tenant.status" /></template>
        <template #actions>
          <UiButton v-if="d.tenant.status !== 'active'" variant="primary" icon="check" @click="setStatus('active')">{{ $t('تفعيل المتجر') }}</UiButton>
          <UiButton v-if="d.tenant.status === 'active'" variant="danger" icon="ban" @click="setStatus('suspended')">{{ $t('إيقاف المتجر') }}</UiButton>
          <UiButton v-if="d.tenant.status === 'suspended'" icon="file" @click="setStatus('archived')">{{ $t('أرشفة') }}</UiButton>
        </template>
      </PageHeader>
      <UiAlert v-if="d.tenant.status !== 'active' && d.tenant.status_reason" tone="warning" :title="$t('سبب الحالة')">{{ d.tenant.status_reason }}</UiAlert>
      <div class="grid auto-4">
        <UiStat :label="$t('الفروع')" :value="d.branches.length" />
        <UiStat :label="$t('المخازن')" :value="d.counts.warehouses" />
        <UiStat :label="$t('الموظفون')" :value="d.counts.staff" />
        <UiStat :label="$t('الأدوار')" :value="d.counts.roles" />
      </div>
      <div class="grid auto-2">
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('المالك') }}</h2></div>
          <div class="panel-body flush">
            <div v-for="o in d.owners" :key="o.id" class="p-row">
              <span class="grow"><strong>{{ o.name }}</strong> <span class="caption t-3 mono ltr">{{ o.username }}</span><br><span class="caption t-3">{{ o.last_login_at ? $t('آخر دخول {0}', [fmtRel(o.last_login_at)]) : $t('لم يدخل بعد') }}</span></span>
              <UiBadge v-if="o.must_change_password" tone="warning">{{ $t('كلمة مرور مؤقتة') }}</UiBadge>
              <UiButton size="sm" icon="key" @click="resetOwner(o)">{{ $t('كلمة مرور جديدة') }}</UiButton>
            </div>
          </div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('بيانات المتجر') }}</h2><a :href="`/login?store=${d.tenant.slug}`" target="_blank" rel="noopener" class="link-btn sm">{{ $t('صفحة الدخول') }}</a></div>
          <div class="panel-body"><dl class="kv">
            <dt>{{ $t('التليفون') }}</dt><dd class="mono ltr">{{ d.tenant.phone || '—' }}</dd>
            <dt>{{ $t('العملة / المنطقة') }}</dt><dd>{{ d.tenant.currency }} · {{ d.tenant.timezone }}</dd>
            <dt>{{ $t('الشكل') }}</dt><dd><span class="hstack">{{ LOOK_NAMES[d.tenant.branding.look] }} <span class="sw-mini" :style="{ background: d.tenant.branding.brand }"></span></span></dd>
            <dt>{{ $t('أُنشئ') }}</dt><dd>{{ fmtDate(d.tenant.created_at, true) }} · {{ d.tenant.created_by }}</dd>
          </dl></div>
        </section>
      </div>
      <section class="panel">
        <div class="panel-head"><h2>{{ $t('الفروع') }}</h2></div>
        <div class="panel-body flush"><div v-for="b in d.branches" :key="b.id" class="p-row"><UiIcon name="store" :size="16" /><span class="grow">{{ b.name }} <span class="caption t-3 mono ltr">{{ b.code }}</span></span><span class="caption t-3">{{ b.city }}</span><UiBadge v-if="b.is_main" tone="primary">{{ $t('رئيسي') }}</UiBadge></div></div>
      </section>
      <section class="panel">
        <div class="panel-head"><h2>{{ $t('الخصائص المفعّلة') }}</h2><span class="caption t-3">{{ $t('صاحب المتجر بيتحكم فيها من «خصائص النظام»') }}</span></div>
        <div class="panel-body stack">
          <div v-for="g in d.modules.groups" :key="g.key" class="stack sm-gap">
            <span class="label">{{ L(g) }}</span>
            <div class="row"><span v-for="m in g.modules.filter((x: any) => x.enabled)" :key="m.key" class="chip" :class="{ on: m.available }">{{ L(m) }}</span><span v-if="!g.modules.some((x: any) => x.enabled)" class="caption t-3">—</span></div>
          </div>
        </div>
      </section>
      <section class="panel">
        <div class="panel-head"><h2>{{ $t('نشاط UPLINKO على المتجر') }}</h2></div>
        <div class="panel-body"><ul class="act"><li v-for="a in d.activity" :key="a.id"><span class="act-dot" :class="a.result" aria-hidden="true"></span><span class="grow sm"><span class="mono ltr">{{ a.actor_label }}</span> · {{ a.action }}<span v-if="a.target_label" class="t-3"> · {{ a.target_label }}</span></span><time class="caption t-3">{{ fmtRel(a.at) }}</time></li></ul></div>
      </section>
    </template>
    <UiModal :open="!!secret" :title="$t('كلمة مرور مؤقتة للمالك')" size="sm" locked @close="secret = null">
      <div class="stack"><p class="sm">{{ $t('ابعتها للمالك. هيغيّرها أول ما يدخل، وأي جلسة مفتوحة بحسابه اتقفلت.') }}</p><UiSecret :secret="secret || ''" @acknowledge="(v: boolean) => (ack = v)" /></div>
      <template #footer><UiButton variant="primary" :disabled="!ack" @click="secret = null">{{ $t('تمام') }}</UiButton></template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiButton, UiBadge, UiStatus, UiStat, UiIcon, UiAlert, UiModal, UiSecret, UiSkeleton, UiError, fmtDate, fmtRel, toast, prompt } from '../../ui';
import { api, errText } from '../../api';
import { LOOK_NAMES } from '../../app/labels';
import { t, L } from '../../i18n';
const route = useRoute();
const d = ref<any>(null); const error = ref<any>(null); const secret = ref<string | null>(null); const ack = ref(false);
async function load() { error.value = null; try { d.value = await api.get(`/api/v1/platform/tenants/${route.params.id}`); } catch (e) { error.value = e; } }
async function setStatus(status: string) {
  const labels: Record<string, string> = { active: t('تفعيل'), suspended: t('إيقاف'), archived: t('أرشفة') };
  const reason = await prompt({ title: t('{0} متجر «{1}»؟', [labels[status], d.value.tenant.name]), message: status === 'suspended' ? t('موظفين المتجر مش هيقدروا يدخلوا لحد ما يتفعّل تاني. البيانات بتفضل محفوظة.') : undefined, label: t('السبب (بيتسجل في السجل)'), confirmLabel: labels[status], danger: status !== 'active' });
  if (reason === null) return;
  if (reason.trim().length < 3) return toast.error(t('اكتب سبب واضح'));
  try { await api.post(`/api/v1/platform/tenants/${d.value.tenant.id}/status`, { status, reason }); toast.success(t('تم')); load(); } catch (e) { toast.error(errText(e)); }
}
async function resetOwner(o: any) {
  const reason = await prompt({ title: t('كلمة مرور جديدة لـ {0}؟', [o.name]), label: t('سبب الطلب (مثال: المالك نسي كلمة المرور)'), confirmLabel: t('إنشاء') });
  if (reason === null) return;
  if (reason.trim().length < 3) return toast.error(t('اكتب سبب واضح'));
  try { const r = await api.post(`/api/v1/platform/tenants/${d.value.tenant.id}/owner-password`, { user_id: o.id, reason }); secret.value = r.temp_password; ack.value = false; load(); } catch (e) { toast.error(errText(e)); }
}
onMounted(load);
</script>
