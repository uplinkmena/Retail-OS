<template>
  <div class="su">
    <div class="su-card">
      <header class="su-head">
        <BrandMark :size="40" />
        <div class="stack" style="gap:2px"><h1>{{ $t('أهلًا بيك في UPLINKO Retail OS') }}</h1><span class="sm t-2">{{ $t('خطوتين وتبدأ تبيع — والبرنامج كله على جهازك.') }}</span></div>
      </header>
      <ol class="su-steps" :aria-label="$t('خطوات الإعداد')">
        <li :class="{ on: step === 1, done: step > 1 }"><span>1</span>{{ $t('التفعيل') }}</li>
        <li :class="{ on: step === 2 }"><span>2</span>{{ $t('بيانات المحل') }}</li>
      </ol>

      <UiSkeleton v-if="!s" :lines="6" />

      <!-- 1: activation -->
      <section v-else-if="step === 1" class="stack">
        <div class="vci-chips" role="tablist">
          <button type="button" role="tab" class="bk-chip" :class="{ on: how === 'online' }" :aria-selected="how === 'online'" @click="how = 'online'">{{ $t('عندي نت — بالسيريال') }}</button>
          <button type="button" role="tab" class="bk-chip" :class="{ on: how === 'offline' }" :aria-selected="how === 'offline'" @click="startOffline">{{ $t('من غير نت') }}</button>
        </div>
        <template v-if="how === 'online'">
          <UiField :label="$t('السيريال')" :hint="$t('اللي طلع في مركز التحكم لما اتعمل الترخيص، أو وصلك من UPLINKO')" :error="actError" v-slot="x"><UiInput :id="x.id" v-model="serial" mono placeholder="XXXXX-XXXXX-XXXXX-XXXXX" autocomplete="off" @enter="activate" /></UiField>
          <UiAlert v-if="!s.online" tone="info">{{ $t('التفعيل بالنت لسه مش متاح على النسخة دي — استخدم «من غير نت».') }}</UiAlert>
          <UiButton variant="primary" icon="check" block :disabled="serial.trim().length < 8 || !s.online" :loading="busy" @click="activate">{{ $t('فعّل') }}</UiButton>
          <p v-if="s.online" class="caption t-2 su-note">{{ $t('الجهاز محتاج نت دلوقتي بس. بعد التفعيل البرنامج بيشتغل من غير نت عادي.') }}</p>
        </template>
        <template v-else>
          <ol class="su-how">
            <li>{{ $t('ابعت الكود ده لـ UPLINKO (واتساب أو تليفون):') }}
              <div class="su-code"><bdi dir="ltr" class="mono">{{ challenge || '…' }}</bdi><UiCopy v-if="challenge" :text="challenge" /></div></li>
            <li>{{ $t('هيبعتولك كود التفعيل — اكتبه أو الصقه هنا، أو افتح ملف التفعيل:') }}</li>
          </ol>
          <UiField :label="$t('كود التفعيل')" v-slot="x"><UiTextarea :id="x.id" v-model="grant" mono :rows="3" /></UiField>
          <label class="ui-btn outline sm su-file"><UiIcon name="upload" :size="14" />{{ $t('افتح ملف التفعيل') }}<input type="file" accept=".txt,.lic,.uca" class="sr-only" @change="readFile" /></label>
          <UiButton variant="primary" icon="check" block :disabled="grant.trim().length < 20" :loading="busy" @click="install">{{ $t('فعّل') }}</UiButton>
        </template>
      </section>

      <!-- 2: the shop -->
      <section v-else class="stack">
        <UiAlert v-if="s.license.customer" tone="success">{{ $t('اتفعّل باسم {0}', [s.license.customer]) }}<template v-if="s.license.days_left != null"> — {{ $t('باقي {0} يوم', [s.license.days_left]) }}</template></UiAlert>
        <div class="dv-label">{{ $t('نوع النشاط') }}</div>
        <div class="su-types" role="radiogroup" :aria-label="$t('نوع النشاط')">
          <button v-for="ty in s.types" :key="ty.code" type="button" role="radio" class="su-type" :class="{ on: f.template === ty.code }" :aria-checked="f.template === ty.code" @click="f.template = ty.code">
            <UiIcon :name="ty.icon || 'store'" :size="20" /><span class="sm">{{ locale === 'en' ? ty.en : ty.ar }}</span>
          </button>
        </div>
        <div class="form-grid">
          <UiField :label="$t('اسم المحل')" v-slot="x"><UiInput :id="x.id" v-model="f.name" :placeholder="$t('قطع غيار السعد')" /></UiField>
          <UiField :label="$t('اسم صاحب المحل')" v-slot="x"><UiInput :id="x.id" v-model="f.owner" /></UiField>
          <UiField :label="$t('رقم موبايلك')" :hint="$t('ده اللي هتدخل بيه')" :error="phoneError" v-slot="x"><UiInput :id="x.id" v-model="f.phone" type="tel" dir="ltr" inputmode="tel" placeholder="01xxxxxxxxx" :invalid="x.invalid" :describedby="x.describedby" /></UiField>
          <UiField :label="$t('كلمة السر')" :hint="$t('أي كلمة سر تفتكرها: أرقام أو حروف أو الاتنين')" v-slot="x"><UiInput :id="x.id" v-model="f.password" type="password" autocomplete="new-password" /></UiField>
          <UiField :label="$t('كلمة السر تاني')" :invalid="!!f.again && f.again !== f.password" v-slot="x"><UiInput :id="x.id" v-model="f.again" type="password" autocomplete="new-password" /></UiField>
        </div>
        <UiButton variant="primary" icon="check" block :disabled="!ok" :loading="busy" @click="createShop">{{ $t('ابدأ') }}</UiButton>
        <!-- a greyed «ابدأ» with no word why made him blame the password; it says what is still missing -->
        <p v-if="missing && started" class="caption su-missing" role="status">{{ missing }}</p>
      </section>
    </div>
    <p class="caption t-3 su-foot"><span class="ltr">UPLINKO Retail OS</span> · {{ $t('بياناتك على الجهاز ده بس، ونسخة احتياطية كل يوم.') }}</p>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { UiAlert, UiButton, UiCopy, UiField, UiIcon, UiInput, UiSkeleton, UiTextarea, toast } from '../../ui';
import { api, errText } from '../../api';
import { locale, t } from '../../i18n';
import { firstRun, loadMe } from '../session';
import BrandMark from '../../shell/BrandMark.vue';
import '../bookings.css';

/** The Windows program's first run: activate, then open the shop. Nothing else opens until both are done. */
const router = useRouter();
const s = ref<any>(null); const busy = ref(false);
const step = computed(() => (s.value?.activated ? 2 : 1));
const how = ref<'online' | 'offline'>('online'); const serial = ref(''); const challenge = ref(''); const grant = ref('');
// the serial as it is printed, XXXXX-XXXXX-XXXXX-XXXXX, however it was typed or pasted (spaces, small letters, no dashes)
watch(serial, (v) => { const raw = String(v || '').toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, 20); const f = (raw.match(/.{1,5}/g) || []).join('-'); if (f !== v) serial.value = f; });
async function load() { s.value = await api.get('/api/v1/setup'); if (!s.value.needed) { firstRun.needed = false; router.replace('/login'); return; } if (s.value && !s.value.online) how.value = 'offline'; if (how.value === 'offline' && !challenge.value && !s.value.activated) startOffline(); }
const actError = ref('');
async function activate() {
  busy.value = true; actError.value = '';
  try {
    const r = await api.post('/api/v1/setup/activate', { key: serial.value.trim() });
    // moved here from another PC: said once, so the owner knows the old one stops
    toast.success(r?.moved ? t('اتفعّل. الترخيص اتنقل من الجهاز «{0}»، وهو هيبقى للقراية بس.', [r.moved.label || r.moved.device || '']) : t('اتفعّل'));
    await load();
  }
  catch (e) { actError.value = errText(e); } finally { busy.value = false; }
}
async function startOffline() {
  how.value = 'offline';
  if (challenge.value) return;
  try { challenge.value = (await api.post('/api/v1/setup/challenge', {})).code; } catch (e) { toast.error(errText(e)); }
}
function readFile(e: Event) {
  const file = (e.target as HTMLInputElement).files?.[0]; if (!file) return;
  file.text().then((txt) => { grant.value = txt.trim(); });
}
async function install() {
  busy.value = true;
  try { await api.post('/api/v1/setup/license', { key: grant.value.trim() }); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
const f = reactive({ template: '', name: '', owner: '', phone: '', password: '', again: '' });
const phoneDigits = computed(() => f.phone.replace(/\D/g, ''));
const phoneOk = computed(() => /^0?1[0-25]\d{8}$/.test(phoneDigits.value));
/** said under the phone once it is long enough to judge: 11 digits starting 01 (10 digits was what kept «ابدأ» grey) */
const phoneError = computed(() => (phoneDigits.value.length >= 10 && !phoneOk.value ? t('رقم الموبايل 11 رقم ويبدأ بـ 01، زي 01012345678') : ''));
/** the first thing still missing before «ابدأ» works, in plain words (empty when everything is there) */
const missing = computed(() => {
  if (!f.template) return t('اختار نوع النشاط');
  if (f.name.trim().length < 2) return t('اكتب اسم المحل');
  if (f.owner.trim().length < 2) return t('اكتب اسم صاحب المحل');
  if (!phoneOk.value) return t('اكتب رقم موبايلك صح: 11 رقم ويبدأ بـ 01');
  if (!f.password) return t('اكتب كلمة السر');
  if (f.password !== f.again) return t('اكتب كلمة السر تاني زي الأولى بالظبط');
  return '';
});
const ok = computed(() => !missing.value);
/** once the owner has started filling the form, never before */
const started = computed(() => !!(f.template || f.name || f.owner || f.phone || f.password));
async function createShop() {
  busy.value = true;
  try {
    const r = await api.post('/api/v1/setup/store', { template: f.template, name: f.name.trim(), owner_name: f.owner.trim(), phone: phoneDigits.value, password: f.password });
    await api.post('/api/v1/auth/login', { store: r.store, username: r.username, password: f.password });
    try { localStorage.setItem('ros.store', r.store); } catch { /* private mode */ }
    // the shop exists now: the router must stop sending every screen back here (it asked once, when the page opened)
    firstRun.needed = false;
    await loadMe(); router.replace('/');
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
onMounted(() => load().catch((e) => toast.error(errText(e))));
</script>
<style>
.su{min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;padding:32px 16px;background:var(--ground)}
.su-card{width:100%;max-width:640px;display:flex;flex-direction:column;gap:22px;padding:28px;background:var(--tile);border:1px solid var(--line);border-radius:var(--r-3);box-shadow:var(--shadow-pop)}
.su-head{display:flex;align-items:center;gap:14px}
.su-head h1{font-size:22px;line-height:30px}
.su-steps{list-style:none;margin:0;padding:0;display:flex;gap:10px}
.su-steps li{flex:1;display:flex;align-items:center;gap:10px;padding:10px 12px;border-radius:var(--r-2);background:var(--tile-2);color:var(--ink-3);font-size:var(--fs-sm);font-weight:600}
.su-steps li span{width:24px;height:24px;border-radius:50%;display:grid;place-items:center;background:var(--tile-3);color:var(--ink-2);font-size:12px}
.su-steps li.on{background:var(--brand-soft);color:var(--ink)}
.su-steps li.on span{background:var(--brand);color:var(--brand-ink)}
.su-steps li.done span{background:var(--ok);color:#fff}
.su-note{margin:0;text-align:center}
.su-missing{margin:-8px 0 0;text-align:center;color:var(--warn-text, var(--ink-2))}
.su-how{margin:0;padding-inline-start:20px;display:flex;flex-direction:column;gap:10px;color:var(--ink-2);font-size:var(--fs-sm)}
.su-code{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:8px;padding:12px 14px;border-radius:var(--r-2);background:var(--tile-2);border:1px dashed var(--line-strong);font-size:18px;letter-spacing:.06em;color:var(--ink)}
.su-file{align-self:flex-start;cursor:pointer}
.su-types{display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:8px;max-height:280px;overflow:auto;padding:2px}
.su-type{display:flex;align-items:center;gap:8px;padding:10px 12px;border:1.5px solid var(--line);border-radius:var(--r-2);background:var(--tile);color:var(--ink-2);text-align:start}
.su-type:hover{border-color:var(--line-strong)}
.su-type.on{border-color:var(--brand);background:var(--brand-soft);color:var(--ink)}
.dv-label{font-weight:600;font-size:var(--fs-sm);color:var(--ink-2)}
.vci-chips{display:flex;flex-wrap:wrap;gap:8px}
.su-foot{text-align:center}
</style>
