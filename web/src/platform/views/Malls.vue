<template>
  <div class="stack lg">
    <PageHeader :title="$t('المولات')" :description="$t('مول له إدارته ومندوبينه، وبيضم محلات بموافقة أصحابها. العميل بيطلب من كذا محل في سلة واحدة وتوصيل واحد.')">
      <template #actions><UiButton v-if="canWrite" variant="primary" icon="plus" @click="form.open = true">{{ $t('مول جديد') }}</UiButton></template>
    </PageHeader>

    <UiSecret v-if="minted" :secret="minted.password" :title="$t('كلمة سر المدير بتتعرض مرة واحدة')"
              :text="$t('الدخول من {0} باسم «{1}». ابعت كلمة السر للمدير بنفسك — هيغيّرها أول ما يدخل. لو ضاعت، اعمل واحدة جديدة من هنا.', [minted.console, minted.username])" @acknowledge="minted = null" />

    <UiError v-if="error" @retry="load" />
    <section v-else class="panel">
      <UiTable :columns="cols" :rows="items" :loading="loading" row-key="id" :empty-title="$t('مفيش مولات لسه')">
        <template #cell-name="{ row }"><span class="stack" style="gap:0"><strong>{{ row.name }}</strong><span class="caption t-3 mono ltr" style="text-align:start">{{ row.code }} · /mall/{{ row.slug }}</span></span></template>
        <template #cell-fee="{ row }"><span class="num">{{ fmtMoney(row.delivery_fee, row.currency) }}</span></template>
        <template #cell-status="{ row }"><UiStatus :status="row.status" /></template>
        <template #cell-act="{ row }">
          <UiMenu v-if="canWrite" :items="[
            { label: $t('افتح صفحة المول'), icon: 'external', action: () => open(`/mall/${row.slug}`) },
            { label: $t('كلمة سر جديدة للمدير'), icon: 'key', action: () => resetManager(row) },
            row.status === 'active' ? { label: $t('إيقاف المول'), icon: 'ban', danger: true, action: () => setStatus(row, 'suspended') } : { label: $t('تشغيل المول'), icon: 'play', action: () => setStatus(row, 'active') },
          ]"><template #trigger><UiButton size="sm" variant="ghost" icon="dots" :aria-label="$t('إجراءات')" /></template></UiMenu>
        </template>
      </UiTable>
    </section>

    <UiDrawer :open="form.open" :title="$t('مول جديد')" @close="form.open = false">
      <div class="stack">
        <UiField :label="$t('اسم المول')" v-slot="x"><UiInput :id="x.id" v-model="form.name" :placeholder="$t('مثلاً: سيتي سنتر')" /></UiField>
        <UiField :label="$t('العنوان في اللينك')" :hint="`${origin}/mall/${form.slug || '…'}`" v-slot="x"><UiInput :id="x.id" v-model="form.slug" dir="ltr" mono /></UiField>
        <div class="form-grid">
          <UiField :label="$t('تليفون المول')" v-slot="x"><UiInput :id="x.id" v-model="form.phone" dir="ltr" inputmode="tel" /></UiField>
          <UiField :label="$t('رسوم التوصيل')" v-slot="x"><UiInput :id="x.id" v-model="form.delivery_fee" dir="ltr" inputmode="decimal" /></UiField>
        </div>
        <UiField :label="$t('العنوان')" v-slot="x"><UiInput :id="x.id" v-model="form.address" /></UiField>
        <h3 class="sm">{{ $t('مدير المول') }}</h3>
        <div class="form-grid">
          <UiField :label="$t('الاسم')" v-slot="x"><UiInput :id="x.id" v-model="form.m_name" /></UiField>
          <UiField :label="$t('اسم الدخول')" v-slot="x"><UiInput :id="x.id" v-model="form.m_user" dir="ltr" mono /></UiField>
        </div>
        <UiField :label="$t('موبايل المدير')" v-slot="x"><UiInput :id="x.id" v-model="form.m_phone" dir="ltr" inputmode="tel" /></UiField>
      </div>
      <template #footer>
        <UiButton variant="primary" :loading="busy === 'new'" :disabled="!ready" @click="create">{{ $t('اعمل المول') }}</UiButton>
        <UiButton variant="ghost" @click="form.open = false">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiDrawer>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiButton, UiDrawer, UiError, UiField, UiInput, UiMenu, UiSecret, UiStatus, UiTable, fmtMoney, prompt, toast } from '../../ui';
import { api, errText } from '../../api';
import { platformMe } from '../session';
import { t } from '../../i18n';

const items = ref<any[]>([]); const loading = ref(true); const error = ref<any>(null); const busy = ref(''); const minted = ref<any>(null);
const origin = location.origin;
const canWrite = computed(() => ['owner', 'admin'].includes(platformMe.value?.role));
const form = reactive({ open: false, name: '', slug: '', phone: '', address: '', delivery_fee: '0', m_name: '', m_user: '', m_phone: '' });
const ready = computed(() => form.name.trim().length >= 2 && /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(form.slug.trim()) && form.slug.trim().length >= 3 && form.m_name.trim().length >= 2 && /^[a-z0-9._-]{3,}$/.test(form.m_user.trim().toLowerCase()));
const cols = [
  { key: 'name', label: t('المول') }, { key: 'stores', label: t('محلات'), num: true, width: '90px' }, { key: 'orders', label: t('طلبات'), num: true, width: '90px' },
  { key: 'fee', label: t('التوصيل'), width: '110px' }, { key: 'status', label: t('الحالة'), width: '110px' }, { key: 'act', label: '', width: '60px' },
];
async function load() { error.value = null; try { items.value = (await api.get('/api/v1/platform/malls')).items; } catch (e) { error.value = e; } finally { loading.value = false; } }
async function create() {
  busy.value = 'new';
  try {
    const r = await api.post('/api/v1/platform/malls', {
      name: form.name.trim(), slug: form.slug.trim().toLowerCase(), phone: form.phone.trim() || null, address: form.address.trim() || null, delivery_fee: Number(form.delivery_fee) || 0,
      manager: { name: form.m_name.trim(), username: form.m_user.trim().toLowerCase(), phone: form.m_phone.trim() || null },
    });
    minted.value = { password: r.temp_password, username: r.manager.username, console: r.links.console };
    Object.assign(form, { open: false, name: '', slug: '', phone: '', address: '', delivery_fee: '0', m_name: '', m_user: '', m_phone: '' });
    await load();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function resetManager(row: any) {
  const reason = await prompt({ title: t('كلمة سر جديدة لمدير «{0}»', [row.name]), label: t('السبب'), placeholder: t('مثلاً: المدير نسي كلمة السر') });
  if (!reason) return;
  try { const r = await api.post(`/api/v1/platform/malls/${row.id}/manager-password`, { reason }); minted.value = { password: r.temp_password, username: r.username, console: `${origin}/mall-staff?mall=${encodeURIComponent(row.slug)}` }; }
  catch (e) { toast.error(errText(e)); }
}
async function setStatus(row: any, status: 'active' | 'suspended') {
  const reason = await prompt({ title: status === 'suspended' ? t('إيقاف «{0}»', [row.name]) : t('تشغيل «{0}»', [row.name]), label: t('السبب') });
  if (!reason) return;
  try { await api.post(`/api/v1/platform/malls/${row.id}/status`, { status, reason }); await load(); } catch (e) { toast.error(errText(e)); }
}
const open = (p: string) => window.open(p, '_blank', 'noopener');
onMounted(load);
</script>
