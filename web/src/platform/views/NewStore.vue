<template>
  <div class="stack lg">
    <PageHeader :title="$t('متجر جديد')" :description="$t('خمس خطوات: نوع النشاط، البيانات، الشكل، الفرع، المالك. كل حاجة تقدر تتعدّل بعدين.')" />

    <!-- done -->
    <section v-if="done" class="panel settle">
      <div class="panel-head"><h2>{{ $t('المتجر جاهز') }}</h2><UiBadge tone="success" dot>{{ done.tenant.code }}</UiBadge></div>
      <div class="panel-body stack">
        <p class="sm">{{ $t('ابعت البيانات دي لصاحب المتجر. أول ما يدخل هيغيّر كلمة المرور.') }}</p>
        <dl class="kv">
          <dt>{{ $t('رابط الدخول') }}</dt><dd><UiCopy :value="done.login.url" /></dd>
          <dt>{{ $t('كود المتجر') }}</dt><dd><UiCopy :value="done.login.store" /></dd>
          <dt>{{ $t('اسم المستخدم') }}</dt><dd><UiCopy :value="done.login.username" /></dd>
        </dl>
        <UiSecret v-if="done.temp_password" :secret="done.temp_password" :title="$t('كلمة المرور المؤقتة (تظهر مرة واحدة)')" :text="$t('انسخها الآن وابعتها للمالك. مش هتظهر تاني، لكن تقدر تعمل واحدة جديدة من صفحة المتجر.')" />
        <div class="row"><UiButton variant="primary" :to="`/platform/stores/${done.tenant.id}`">{{ $t('فتح صفحة المتجر') }}</UiButton><UiButton @click="reset">{{ $t('إنشاء متجر آخر') }}</UiButton></div>
      </div>
    </section>

    <template v-else>
      <ol class="steps" :aria-label="$t('خطوات الإنشاء')">
        <li v-for="(s, i) in steps" :key="s" :class="{ on: step === i, done: step > i }"><button type="button" :disabled="i > maxStep" @click="step = i"><span class="num">{{ i + 1 }}</span>{{ s }}</button></li>
      </ol>

      <section class="panel settle" :key="step">
        <div class="panel-body stack">
          <!-- 1 template -->
          <template v-if="step === 0">
            <h2>{{ $t('نوع النشاط') }}</h2>
            <p class="sm t-2">{{ $t('بيحدد الخصائص والأدوار والشكل اللي المتجر هيبدأ بيها.') }}</p>
            <div class="grid auto-3">
              <button v-for="tp in cat?.templates" :key="tp.code" type="button" class="pick" :class="{ on: form.template === tp.code }" @click="pickTemplate(tp)">
                <span class="tpl-ico"><UiIcon :name="tp.icon" :size="18" /></span>
                <strong>{{ L(tp) }}</strong>
                <span v-if="locale === 'ar'" class="caption t-2">{{ tp.desc }}</span>
                <span class="caption t-3">{{ $t('{0} خاصية · {1} دور', [tp.modules.length, tp.roles.length]) }}</span>
              </button>
            </div>
          </template>

          <!-- 2 store -->
          <template v-if="step === 1">
            <h2>{{ $t('بيانات المتجر') }}</h2>
            <div class="form-grid">
              <UiField :label="$t('اسم المتجر')" required v-slot="x"><UiInput :id="x.id" v-model="form.name" /></UiField>
              <UiField :label="$t('رابط / كود المتجر')" required :hint="slugHint" :error="slugErr" v-slot="x"><UiInput :id="x.id" v-model="form.slug" mono :placeholder="'yasmin-market'" @update:model-value="checkSlug" :invalid="x.invalid" /></UiField>
              <UiField :label="$t('تليفون المتجر')" v-slot="x"><UiInput :id="x.id" v-model="form.phone" mono inputmode="tel" /></UiField>
              <UiField :label="$t('العملة')" v-slot="x"><UiSelect :id="x.id" v-model="form.currency" :options="['EGP', 'SAR', 'AED', 'KWD', 'QAR', 'USD'].map((c) => ({ value: c, label: c }))" /></UiField>
            </div>
          </template>

          <!-- 3 look -->
          <template v-if="step === 2">
            <h2>{{ $t('الشكل') }}</h2>
            <p class="sm t-2">{{ $t('المقترح لنشاطك متعلّم. صاحب المتجر يقدر يغيّره في أي وقت.') }}</p>
            <div class="grid auto-3">
              <button v-for="l in cat?.looks" :key="l.key" type="button" class="pick" :class="{ on: form.look === l.key }" @click="form.look = l.key; form.brand = l.brand">
                <span class="look-prev" :class="'lp-' + l.key" aria-hidden="true"><i></i><i></i><i></i><b></b></span>
                <span class="row between"><strong>{{ L(l) }}</strong><UiBadge v-if="l.key === tpl?.look" tone="primary">{{ $t('مقترح') }}</UiBadge></span>
                <span v-if="locale === 'ar'" class="caption t-2">{{ l.desc }}</span>
              </button>
            </div>
            <UiField :label="$t('لون المتجر')" v-slot="x"><div class="hstack"><input :id="x.id" type="color" v-model="form.brand" class="color-in" /><UiInput v-model="form.brand" mono style="max-width:130px" /></div></UiField>
          </template>

          <!-- 4 branch -->
          <template v-if="step === 3">
            <h2>{{ $t('الفرع الرئيسي') }}</h2>
            <div class="form-grid">
              <UiField :label="$t('اسم الفرع')" required v-slot="x"><UiInput :id="x.id" v-model="form.branch.name" /></UiField>
              <UiField :label="$t('المدينة / المنطقة')" v-slot="x"><UiInput :id="x.id" v-model="form.branch.city" /></UiField>
              <UiField :label="$t('تليفون الفرع')" v-slot="x"><UiInput :id="x.id" v-model="form.branch.phone" mono inputmode="tel" /></UiField>
            </div>
            <UiField :label="$t('العنوان')" v-slot="x"><UiTextarea :id="x.id" v-model="form.branch.address" :rows="2" /></UiField>
          </template>

          <!-- 5 owner -->
          <template v-if="step === 4">
            <h2>{{ $t('صاحب المتجر') }}</h2>
            <div class="form-grid">
              <UiField :label="$t('الاسم')" required v-slot="x"><UiInput :id="x.id" v-model="form.owner.name" /></UiField>
              <UiField :label="$t('اسم المستخدم')" required :hint="$t('حروف إنجليزي صغيرة وأرقام و . - _')" v-slot="x"><UiInput :id="x.id" v-model="form.owner.username" mono /></UiField>
              <UiField :label="$t('الموبايل')" v-slot="x"><UiInput :id="x.id" v-model="form.owner.phone" mono inputmode="tel" /></UiField>
              <UiField :label="$t('كلمة مرور مبدئية')" :hint="$t('سيبها فاضية ونعمل كلمة مؤقتة تظهر مرة واحدة')" v-slot="x"><UiInput :id="x.id" v-model="form.owner.password" type="password" autocomplete="new-password" /></UiField>
            </div>
            <div class="review">
              <span class="label">{{ $t('مراجعة') }}</span>
              <dl class="kv">
                <dt>{{ $t('النشاط') }}</dt><dd>{{ tplName }}</dd>
                <dt>{{ $t('المتجر') }}</dt><dd>{{ form.name }} <span class="mono ltr caption t-3">{{ form.slug }}</span></dd>
                <dt>{{ $t('الشكل') }}</dt><dd><span class="hstack">{{ lookName }} <span class="sw-mini" :style="{ background: form.brand }"></span></span></dd>
                <dt>{{ $t('الفرع') }}</dt><dd>{{ form.branch.name }}</dd>
                <dt>{{ $t('الخصائص') }}</dt><dd class="sm t-2">{{ $t('{0} خاصية', [tpl?.modules.length || 0]) }}</dd>
              </dl>
            </div>
          </template>
          <UiAlert v-if="err" tone="danger">{{ err }}</UiAlert>
        </div>
        <div class="panel-foot">
          <UiButton v-if="step > 0" icon="chevron-right" @click="step--">{{ $t('السابق') }}</UiButton>
          <div class="grow"></div>
          <UiButton v-if="step < 4" variant="primary" :disabled="!canNext" @click="next">{{ $t('التالي') }}</UiButton>
          <UiButton v-else variant="primary" icon="check" :loading="busy" :disabled="!canNext" @click="create">{{ $t('إنشاء المتجر') }}</UiButton>
        </div>
      </section>
    </template>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiButton, UiBadge, UiIcon, UiField, UiInput, UiSelect, UiTextarea, UiAlert, UiCopy, UiSecret, toast } from '../../ui';
import { api, errText } from '../../api';
import { t, L, locale } from '../../i18n';

const cat = ref<any>(null);
const steps = computed(() => [t('نوع النشاط'), t('بيانات المتجر'), t('الشكل'), t('الفرع'), t('المالك')]);
const step = ref(0); const maxStep = ref(0); const busy = ref(false); const err = ref(''); const done = ref<any>(null);
const blank = () => ({ template: '', name: '', slug: '', phone: '', currency: 'EGP', look: 'wardiya', brand: '#F2B233', branch: { name: t('الفرع الرئيسي'), city: '', address: '', phone: '' }, owner: { name: '', username: 'owner', phone: '', password: '' } });
const form = reactive(blank());
const tpl = computed(() => cat.value?.templates.find((x: any) => x.code === form.template));
const tplName = computed(() => L(tpl.value));
const lookName = computed(() => L(cat.value?.looks.find((l: any) => l.key === form.look)));
const slugOk = ref<boolean | null>(null); const slugErr = ref('');
const slugHint = computed(() => (slugOk.value ? t('متاح ✓ — صفحة الدخول: /login?store={0}', [form.slug]) : t('حروف إنجليزي صغيرة وأرقام وشرطة، 3 حروف على الأقل')));
let tm: any;
function checkSlug() {
  clearTimeout(tm); slugOk.value = null; slugErr.value = '';
  form.slug = form.slug.toLowerCase().replace(/\s+/g, '-');
  if (form.slug.length < 3) return;
  tm = setTimeout(async () => {
    const r = await api.get(`/api/v1/platform/slug-check?slug=${encodeURIComponent(form.slug)}`).catch(() => null);
    slugOk.value = !!r?.ok;
    slugErr.value = r?.ok ? '' : r?.reason === 'format' ? t('صيغة غير صحيحة') : r?.reason === 'reserved' ? t('الاسم ده محجوز') : t('الرابط مستخدم لمتجر تاني');
  }, 300);
}
function pickTemplate(tp: any) { form.template = tp.code; const l = cat.value.looks.find((x: any) => x.key === tp.look); form.look = l.key; form.brand = l.brand; }
const canNext = computed(() => [
  !!form.template,
  form.name.trim().length >= 2 && slugOk.value === true,
  /^#[0-9a-f]{6}$/i.test(form.brand),
  form.branch.name.trim().length >= 2,
  form.owner.name.trim().length >= 2 && /^[a-z0-9._-]{3,40}$/.test(form.owner.username) && (!form.owner.password || form.owner.password.length >= 8),
][step.value]);
function next() { step.value++; maxStep.value = Math.max(maxStep.value, step.value); err.value = ''; }
async function create() {
  busy.value = true; err.value = '';
  try {
    const body = { template: form.template, name: form.name.trim(), slug: form.slug, phone: form.phone || null, currency: form.currency, look: form.look, brand: form.brand,
      branch: { name: form.branch.name, city: form.branch.city || null, address: form.branch.address || null, phone: form.branch.phone || null },
      owner: { name: form.owner.name, username: form.owner.username, phone: form.owner.phone || null, ...(form.owner.password ? { password: form.owner.password } : {}) } };
    done.value = await api.post('/api/v1/platform/tenants', body);
    toast.success(t('تم إنشاء المتجر'));
  } catch (e) { err.value = errText(e); } finally { busy.value = false; }
}
function reset() { Object.assign(form, blank()); step.value = 0; maxStep.value = 0; done.value = null; slugOk.value = null; }
onMounted(async () => { cat.value = await api.get('/api/v1/platform/catalog'); });
</script>
<style>
.steps{list-style:none;margin:0;padding:0;display:flex;gap:6px;flex-wrap:wrap}
.steps button{display:inline-flex;align-items:center;gap:8px;height:38px;padding:0 14px 0 8px;border-radius:var(--r-pill);border:1px solid var(--line);background:var(--tile);color:var(--ink-3);font-size:var(--fs-sm)}
[dir="rtl"] .steps button{padding:0 8px 0 14px}
.steps button .num{width:24px;height:24px;border-radius:50%;display:grid;place-items:center;background:var(--tile-3);font-size:12px;font-weight:700}
.steps li.on button{border-color:var(--brand);color:var(--ink)}
.steps li.on button .num{background:var(--brand);color:var(--brand-ink)}
.steps li.done button{color:var(--ink-2)}
.steps li.done button .num{background:var(--ok);color:#fff}
.review{padding:14px;border:1px solid var(--line);border-radius:var(--r-2);background:var(--tile-2);display:flex;flex-direction:column;gap:8px}
</style>
