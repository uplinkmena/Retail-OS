<template>
  <div class="stack lg">
    <header class="ov-hero settle">
      <div class="stack sm-gap">
        <span class="caption t-3">{{ greeting }}</span>
        <h1>{{ me?.user.name }}</h1>
        <p class="sm t-2">{{ $t('{0} · {1} · شكل «{2}»', [data?.store.name || me?.tenant.name, data?.store.template_name || me?.tenant.template_name, data?.store.look || '']) }}</p>
      </div>
    </header>

    <UiError v-if="error" :request-id="error?.body?.request_id" @retry="load" />

    <section v-if="setupLeft.length || loading" class="panel settle">
      <div class="panel-head"><h2>{{ $t('جهّز {your_place}') }}</h2><span class="caption t-3 num">{{ $t('{0} من {1} خلصت', [setupDone, setup.length]) }}</span></div>
      <div class="panel-body flush">
        <UiSkeleton v-if="loading" :lines="4" style="padding:18px" />
        <ol v-else class="setup">
          <li v-for="s in setup" :key="s.key" class="setup-item" :class="{ done: s.done }">
            <span class="setup-dot" aria-hidden="true"><UiIcon v-if="s.done" name="check" :size="14" /></span>
            <span class="grow"><strong>{{ SETUP[s.key]?.title }}</strong><span class="caption t-3 setup-sub">{{ SETUP[s.key]?.text }}</span></span>
            <UiButton v-if="!s.done" size="sm" :to="s.to" variant="secondary">{{ SETUP[s.key]?.cta }}</UiButton>
            <span v-else class="caption t-ok">{{ $t('تم') }}</span>
          </li>
        </ol>
      </div>
    </section>

    <div v-if="data?.today" class="grid auto-4">
      <UiStat :label="$t('مبيعات النهاردة')" :value="fmtMoney(data.today.sales, currency)" :hint="$t('{0} فاتورة', [data.today.invoices])" :loading="loading" to="/sales" tone="primary" />
      <UiStat v-if="data.today.profit !== undefined" :label="$t('مجمل ربح النهاردة')" :value="fmtMoney(data.today.profit, currency)" :hint="$t('بعد تكلفة البضاعة والضريبة')" :loading="loading" />
      <UiStat v-if="Number(data.today.returns) > 0" :label="$t('مرتجعات النهاردة')" :value="fmtMoney(data.today.returns, currency)" :loading="loading" tone="warning" />
      <UiStat v-if="Number(data.today.credit) > 0" :label="$t('اتباع آجل النهاردة')" :value="fmtMoney(data.today.credit, currency)" :loading="loading" to="/customers" />
      <UiStat v-if="data.today.open_shifts !== null && data.today.open_shifts > 0" :label="$t('ورديات مفتوحة')" :value="data.today.open_shifts" :loading="loading" to="/shifts" tone="warning" />
    </div>

    <div class="grid auto-4">
      <UiStat :label="$t('الفروع')" :value="data?.counts.branches" :loading="loading" to="/branches" />
      <UiStat :label="$t('المخازن')" :value="data?.counts.warehouses" :loading="loading" to="/branches" />
      <UiStat :label="$t('موظفين نشطين')" :value="data?.counts.staff_active" :hint="data?.counts.staff_disabled ? $t('{0} موقوف', [data.counts.staff_disabled]) : ''" :loading="loading" to="/staff" />
      <UiStat :label="$t('الخصائص المفعّلة')" :value="data?.counts.modules_enabled" :hint="$t('{0} شغالة الآن', [data?.counts.modules_ready ?? 0])" :loading="loading" to="/modules" />
    </div>

    <div class="grid auto-2">
      <section class="panel">
        <div class="panel-head"><h2>{{ $t('جاي لك') }}</h2><router-link to="/modules" class="link-btn sm">{{ $t('خصائص النظام') }}</router-link></div>
        <div class="panel-body">
          <UiSkeleton v-if="loading" :lines="4" />
          <p v-else-if="!data?.upcoming.length" class="sm t-2">{{ $t('كل الخصائص اللي اخترتها شغالة.') }}</p>
          <ol v-else class="road">
            <li v-for="u in data.upcoming" :key="u.milestone"><span class="road-m num">M{{ u.milestone }}</span><span class="sm">{{ u.modules.join('، ') }}</span></li>
          </ol>
          <p class="caption t-3" style="margin-top:12px">{{ $t('الخصائص دي مفعّلة عندك وهتشتغل تلقائيًا أول ما مرحلتها تنزل، من غير أي إعداد جديد.') }}</p>
        </div>
      </section>
      <section v-if="can('audit.view')" class="panel">
        <div class="panel-head"><h2>{{ $t('آخر النشاط') }}</h2><router-link to="/audit" class="link-btn sm">{{ $t('سجل التدقيق') }}</router-link></div>
        <div class="panel-body">
          <UiSkeleton v-if="loading" :lines="5" />
          <ul v-else class="act">
            <li v-for="a in data?.recent" :key="a.id"><span class="act-dot" :class="a.result" aria-hidden="true"></span><span class="grow sm"><strong>{{ a.actor_label }}</strong> · {{ actionLabel(a.action) }}<span v-if="a.target_label" class="t-3"> · {{ a.target_label }}</span></span><time class="caption t-3 num" :datetime="a.at">{{ fmtRel(a.at) }}</time></li>
          </ul>
        </div>
      </section>
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { UiStat, UiSkeleton, UiIcon, UiButton, UiError, fmtRel, fmtMoney } from '../../ui';
import { api } from '../../api';
import { me, can } from '../session';

import { t } from '../../i18n';
import { actionLabel } from '../labels';

const currency = computed(() => me.value?.tenant.currency || 'EGP');

const data = ref<any>(null); const loading = ref(true); const error = ref<any>(null);
const setup = computed<any[]>(() => data.value?.setup || []);
const setupDone = computed(() => setup.value.filter((s) => s.done).length);
const setupLeft = computed(() => setup.value.filter((s) => !s.done));
const greeting = computed(() => { const h = new Date().getHours(); return h < 12 ? t('صباح الخير') : t('مساء الخير'); });
const SETUP: Record<string, { title: string; text: string; cta: string }> = {
  password: { title: t('كلمة مرور خاصة بيك'), text: t('بدّل كلمة المرور المؤقتة بكلمة تعرفها أنت بس.'), cta: t('تغيير') },
  logo: { title: t('لوجو {place}'), text: t('بيظهر في النظام وعلى الإيصالات وتطبيق العميل.'), cta: t('رفع اللوجو') },
  profile: { title: t('بيانات التواصل'), text: t('الرقم والعنوان، بيظهروا {to_customer} في الرسائل والإيصال.'), cta: t('إكمال البيانات') },
  branch: { title: t('عنوان وتليفون الفرع'), text: t('العميل بيحتاجهم وقت الاستلام من الفرع.'), cta: t('تعديل الفرع') },
  products: { title: t('ضيف أصنافك'), text: t('أول 5 أصناف بصورها وأسعارها، أو استوردهم مرة واحدة من ملف.'), cta: t('إضافة أصناف') },
  staff: { title: t('ضيف فريقك'), text: t('كاشير ومدير بصلاحيات مناسبة لكل واحد.'), cta: t('إضافة موظف') },
  modules: { title: t('راجع خصائص النظام'), text: t('فعّل اللي محتاجه نشاطك ووقّف الباقي.'), cta: t('مراجعة') },
};
async function load() {
  error.value = null;
  try { data.value = await api.get('/api/v1/overview'); } catch (e) { error.value = e; } finally { loading.value = false; }
}
onMounted(load);
</script>
<style>
.ov-hero h1{font-size:28px;line-height:38px}
.setup{list-style:none;margin:0;padding:0}
.setup-item{display:flex;align-items:center;gap:14px;padding:14px 18px;border-bottom:1px solid var(--line)}
.setup-item:last-child{border-bottom:0}
.setup-item .grow{display:flex;flex-direction:column;gap:2px}
.setup-dot{width:24px;height:24px;flex:none;border-radius:50%;border:1.5px dashed var(--line-strong);display:grid;place-items:center}
.setup-item.done .setup-dot{border:0;background:var(--ok);color:#fff}
.setup-item.done strong{color:var(--ink-3);font-weight:500}
.road{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:10px}
.road li{display:flex;gap:12px;align-items:baseline}
.road-m{flex:none;min-width:42px;text-align:center;font-size:12px;font-weight:700;padding:2px 8px;border-radius:var(--r-pill);background:var(--tile-2);color:var(--ink-2);direction:ltr}
</style>
