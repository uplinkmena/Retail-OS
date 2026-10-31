<template>
  <div class="stack lg">
    <header class="stack sm-gap">
      <h1>{{ $t('إعدادات المنصة') }}</h1>
      <p class="t-2 sm">{{ $t('حاجات بتخص النظام كله، مش متجر بعينه.') }}</p>
    </header>

    <section class="panel">
      <div class="panel-head"><h2>{{ $t('شعار المنصة') }}</h2></div>
      <div class="panel-body brand-row">
        <div class="brand-box"><img v-if="brand.logo_url" :src="brand.logo_url" :alt="$t('شعار المنصة')" /><span v-else class="caption t-3">{{ $t('الشعار الأصلي') }}</span></div>
        <div class="stack sm-gap grow">
          <p class="sm t-2">{{ $t('بيظهر في لوحة المنصة، وصفحة دخول الموظفين، وأيقونة المتصفح والبرنامج المتثبّت، وتحت في كل شاشة. لوجو كل متجر بيفضل زي ما هو على شاشات المتجر نفسه.') }}</p>
          <p class="caption t-3">{{ $t('PNG أو JPG أو WebP لحد 8 ميجا. الأفضل صورة مربعة.') }}</p>
          <div class="row">
            <label class="ui-btn secondary" :class="{ loading: logoBusy, disabled: !isOwner }"><UiIcon name="upload" :size="16" />{{ brand.logo_url ? $t('تغيير الشعار') : $t('رفع الشعار') }}<input type="file" accept="image/png,image/jpeg,image/webp,image/gif" class="sr-only" :disabled="!isOwner || logoBusy" @change="uploadLogo" /></label>
            <UiButton v-if="brand.logo_url && isOwner" variant="ghost" icon="trash" @click="removeLogo">{{ $t('رجّع الشعار الأصلي') }}</UiButton>
          </div>
          <p v-if="!isOwner" class="caption t-3">{{ $t('المالك بس اللي يقدر يغيّر الشعار.') }}</p>
        </div>
      </div>
    </section>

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

    <section class="panel">
      <div class="panel-head"><h2>{{ $t('نموذج المساعد الذكي') }}</h2></div>
      <div class="panel-body stack">
        <UiAlert tone="info">{{ $t('أي مزوّد بيتكلم بواجهة OpenAI: OpenAI أو Groq أو OpenRouter أو Ollama على نفس الجهاز. المساعد بيشوف أدوات قراءة بس، في حدود صلاحيات اللي بيسأل.') }}</UiAlert>
        <div class="form-grid">
          <UiField :label="$t('عنوان الـ API')" :hint="$t('مثال: https://api.openai.com/v1 — أو http://ollama:11434/v1')" v-slot="x"><UiInput :id="x.id" v-model="ai.base_url" mono dir="ltr" placeholder="https://…/v1" /></UiField>
          <UiField :label="$t('اسم الموديل')" v-slot="x"><UiInput :id="x.id" v-model="ai.model" mono dir="ltr" placeholder="gpt-4o-mini" /></UiField>
          <UiField :label="$t('المفتاح')" :hint="ai.has_key ? $t('محفوظ. سيبه فاضي عشان يفضل زي ما هو.') : $t('فاضي لو الموديل محلي ومش محتاج مفتاح.')" v-slot="x"><UiInput :id="x.id" v-model="aiKey" type="password" dir="ltr" :placeholder="ai.has_key ? '••••••••' : ''" /></UiField>
          <UiField :label="$t('حد الأسئلة لكل محل في اليوم')" v-slot="x"><UiInput :id="x.id" v-model.number="ai.daily_cap" type="number" min="1" max="2000" /></UiField>
        </div>
        <div class="row"><UiButton variant="primary" :loading="aiBusy" @click="saveAi">{{ $t('حفظ') }}</UiButton></div>
      </div>
    </section>

    <section class="panel">
      <div class="panel-head">
        <h2>{{ $t('النسخ الاحتياطي') }}</h2>
        <UiButton v-if="b" size="sm" icon="download" :loading="running" @click="runNow">{{ $t('خد نسخة دلوقتي') }}</UiButton>
      </div>
      <UiSkeleton v-if="!b" :lines="6" />
      <template v-else>
        <div class="panel-body stack">
          <UiAlert :tone="lastTone" :title="lastTitle">{{ lastText }}</UiAlert>
          <UiSwitch v-model="b.settings.enabled" :label="$t('خد نسخة كل يوم لوحدك')" :hint="$t('النسخة فيها قاعدة البيانات والصور، وبتتأكد من نفسها قبل ما تتسجل.')" />
          <div class="form-grid">
            <UiField :label="$t('الساعة')" v-slot="x"><UiInput :id="x.id" v-model="b.settings.at" type="time" /></UiField>
            <UiField :label="$t('مجلد النسخ على الجهاز')" v-slot="x"><UiInput :id="x.id" v-model="b.settings.local_dir" mono dir="ltr" /></UiField>
            <UiField :label="$t('يحتفظ بكام نسخة على الجهاز')" :hint="$t('صفر = مايمسحش أي نسخة أبدًا.')" v-slot="x">
              <UiInput :id="x.id" v-model.number="b.settings.keep_local" type="number" min="0" />
            </UiField>
          </div>
        </div>

        <div class="panel-body stack">
          <span class="label">{{ $t('فلاشة أو هارد خارجي') }}</span>
          <UiSwitch v-model="b.settings.removable.enabled" :label="$t('انسخ كمان على الفلاشة لما تكون متركّبة')"
                    :hint="$t('النظام بيعرف الفلاشة من ملف علامة عليها، مش من حرف السواقة — عشان الحرف بيتغير كل مرة.')" />
          <div v-if="b.settings.removable.enabled" class="form-grid">
            <UiField :label="$t('اسم ملف العلامة')" :hint="$t('اعمل ملف فاضي بالاسم ده في جذر الفلاشة.')" v-slot="x">
              <UiInput :id="x.id" v-model="b.settings.removable.marker" mono dir="ltr" />
            </UiField>
            <UiField :label="$t('يحتفظ بكام نسخة على الفلاشة')" v-slot="x"><UiInput :id="x.id" v-model.number="b.settings.removable.keep" type="number" min="0" /></UiField>
          </div>
          <p v-if="b.settings.removable.enabled" class="caption" :class="b.removable_now ? 't-ok' : 't-3'">
            {{ b.removable_now ? $t('متركّبة دلوقتي: {0}', [b.removable_now]) : $t('مفيش فلاشة متركّبة عليها العلامة دلوقتي.') }}
          </p>
        </div>

        <div class="panel-body stack">
          <span class="label">{{ $t('نسخة برّه الجهاز') }}</span>
          <UiField :label="$t('تروح فين')" v-slot="x">
            <UiSelect :id="x.id" v-model="b.settings.remote.kind" :options="[{ value: 'none', label: $t('مفيش') }, { value: 'webdav', label: $t('Nextcloud / WebDAV') }]" />
          </UiField>
          <template v-if="b.settings.remote.kind === 'webdav'">
            <UiField :label="$t('عنوان WebDAV')" :hint="$t('من Nextcloud: الإعدادات ← تحت يسار الملفات، وبيبقى شكله كده.')" v-slot="x">
              <UiInput :id="x.id" v-model="b.settings.remote.url" mono dir="ltr" placeholder="https://cloud.example.com/remote.php/dav/files/USER" />
            </UiField>
            <div class="form-grid">
              <UiField :label="$t('اسم المستخدم')" v-slot="x"><UiInput :id="x.id" v-model="b.settings.remote.user" mono dir="ltr" /></UiField>
              <UiField :label="$t('كلمة مرور التطبيق')" :hint="b.settings.remote.has_password ? $t('محفوظة. سيبها فاضية عشان تفضل زي ما هي.') : $t('اعمل «كلمة مرور تطبيق» من Nextcloud، مش كلمة مرور حسابك.')" v-slot="x">
                <UiInput :id="x.id" v-model="remotePassword" type="password" dir="ltr" :placeholder="b.settings.remote.has_password ? '••••••••' : ''" />
              </UiField>
              <UiField :label="$t('المجلد')" v-slot="x"><UiInput :id="x.id" v-model="b.settings.remote.dir" mono dir="ltr" /></UiField>
              <UiField :label="$t('يحتفظ بكام نسخة هناك')" v-slot="x"><UiInput :id="x.id" v-model.number="b.settings.remote.keep" type="number" min="0" /></UiField>
            </div>
            <UiField :label="$t('شهادة CA (لو السيرفر بشهادة من عندك)')"
                     :hint="$t('سيبها فاضية لو السيرفر بشهادة عادية من الإنترنت. الصق هنا محتوى ملف الـ CA كامل — النظام هيتأكد من السيرفر بيها بدل ما يبطّل يتأكد.')" v-slot="x">
              <UiTextarea :id="x.id" v-model="b.settings.remote.ca_cert" mono :rows="4" placeholder="-----BEGIN CERTIFICATE-----" />
            </UiField>
            <UiField :label="$t('بصمة مفتاح السيرفر (اختياري)')"
                     :hint="$t('لو الشهادة على اسم تاني — زي شهادة عامة بـ *.example — ثبّت المفتاح نفسه هنا. ساعتها الرفع بيمشي لو ده بالظبط نفس السيرفر، والتأكد بيبقى أقوى مش أضعف.')" v-slot="x">
              <UiInput :id="x.id" v-model="b.settings.remote.pin" mono dir="ltr" placeholder="sha256//..." />
            </UiField>
            <div class="row" style="gap:8px;align-items:center">
              <UiButton size="sm" variant="ghost" :loading="testing" @click="testRemote">{{ $t('جرّب الاتصال') }}</UiButton>
              <UiButton v-if="testResult && testResult.seen_pin" size="sm" variant="ghost" @click="adoptPin">{{ $t('ثبّت المفتاح اللي رده السيرفر') }}</UiButton>
              <span v-if="testResult" class="caption" :class="testResult.ok ? 't-ok' : 't-bad'">
                {{ testResult.ok ? $t('السيرفر رد وقبل الدخول ✅') : (testResult.error_ar || testResult.error) }}
              </span>
              <span v-if="testResult && testResult.seen_pin" class="caption t-3 mono ltr">{{ testResult.seen_pin }}</span>
              <span v-else class="caption t-3">{{ $t('احفظ الأول، وبعدين جرّب.') }}</span>
            </div>
          </template>
        </div>

        <div class="panel-body stack">
          <span class="label">{{ $t('التشفير') }}</span>
          <UiSwitch v-model="b.settings.encrypt" :label="$t('شفّر النسخة قبل ما تطلع من الجهاز')"
                    :hint="$t('اللي بيستلم النسخة برّه مابيقدرش يقراها. لو الكلمة السرية ضاعت، النسخة مابترجعش — احفظها في مكان أمان.')" />
          <UiField v-if="b.settings.encrypt" :label="$t('الكلمة السرية')" :hint="b.settings.has_passphrase ? $t('محفوظة. سيبها فاضية عشان تفضل زي ما هي.') : ''" v-slot="x">
            <UiInput :id="x.id" v-model="passphrase" type="password" dir="ltr" :placeholder="b.settings.has_passphrase ? '••••••••' : ''" />
          </UiField>
        </div>

        <div class="panel-body row">
          <UiButton variant="primary" :loading="savingBackup" @click="saveBackup">{{ $t('حفظ') }}</UiButton>
          <span v-if="b.disk" class="caption t-3">{{ $t('فاضي على القرص: {0}', [human(b.disk.free)]) }} · {{ $t('النسخ شايلة {0}', [human(b.counts.bytes)]) }}</span>
        </div>

        <div class="panel-body flush">
          <UiTable :columns="cols" :rows="b.items" row-key="id">
            <template #cell-code="{ row }">
              <span class="stack" style="gap:0">
                <strong class="mono ltr" style="text-align:start">{{ row.code }}</strong>
                <span class="caption t-3">{{ TRIGGER[row.trigger] || row.trigger }}<template v-if="row.encrypted"> · {{ $t('مشفّرة') }}</template></span>
              </span>
            </template>
            <template #cell-started_at="{ row }"><span class="sm">{{ fmtDate(row.started_at, true) }}</span></template>
            <template #cell-size_bytes="{ row }"><span class="num">{{ human(row.size_bytes) }}</span></template>
            <template #cell-where="{ row }">
              <span class="row" style="gap:6px">
                <UiBadge v-for="d in (row.destinations || [])" :key="d.kind" :tone="d.ok ? 'success' : 'danger'" :title="d.error || d.path || d.url || ''">
                  {{ WHERE[d.kind] || d.kind }}
                </UiBadge>
                <span v-if="!(row.destinations || []).length" class="t-3">—</span>
              </span>
            </template>
            <template #cell-verified="{ row }">
              <UiBadge v-if="row.verified" :tone="row.verified.ok ? 'success' : 'danger'" dot>{{ row.verified.ok ? $t('اتجربت') : $t('فشلت التجربة') }}</UiBadge>
              <UiButton v-else-if="row.status === 'ok'" size="sm" variant="ghost" :loading="verifying === row.id" @click="verify(row)">{{ $t('جرّب استرجاعها') }}</UiButton>
              <span v-else class="t-3">—</span>
            </template>
            <template #cell-status="{ row }">
              <UiBadge :tone="row.status === 'ok' ? 'success' : row.status === 'running' ? 'info' : 'danger'" dot>
                {{ row.status === 'ok' ? $t('تمام') : row.status === 'running' ? $t('شغالة') : $t('فشلت') }}
              </UiBadge>
            </template>
            <template #empty><UiEmpty icon="download" :title="$t('لسه مفيش نسخ')" :text="$t('اضغط «خد نسخة دلوقتي» عشان تجرّب الإعدادات.')" /></template>
          </UiTable>
        </div>
      </template>
    </section>
  </div>
</template>
<script setup lang="ts">
import { computed, ref } from 'vue';
import { UiAlert, UiBadge, UiButton, UiEmpty, UiField, UiIcon, UiInput, UiSelect, UiSkeleton, UiSwitch, UiTable, UiTextarea, confirm, fmtDate, toast } from '../../ui';
import { api, errText } from '../../api';
import { t } from '../../i18n';
import { brand, setBrand } from '../../brand';
import { platformMe } from '../session';

const isOwner = computed(() => platformMe.value?.role === 'owner');
const logoBusy = ref(false);
async function uploadLogo(e: Event) {
  const input = e.target as HTMLInputElement; const file = input.files?.[0]; input.value = '';
  if (!file) return;
  logoBusy.value = true;
  try { setBrand(await api.upload('/api/v1/platform/settings/branding/logo', file, file.name)); toast.success(t('الشعار اتغيّر')); }
  catch (err) { toast.error(errText(err)); } finally { logoBusy.value = false; }
}
async function removeLogo() {
  if (!(await confirm({ title: t('ترجع الشعار الأصلي؟'), confirmLabel: t('رجّعه'), danger: true }))) return;
  try { setBrand(await api.del('/api/v1/platform/settings/branding/logo')); } catch (err) { toast.error(errText(err)); }
}

const data = ref<any>(null); const url = ref(''); const busy = ref(false);
const b = ref<any>(null); const savingBackup = ref(false);
const testing = ref(false); const testResult = ref<any>(null); const running = ref(false); const verifying = ref('');
const remotePassword = ref(''); const passphrase = ref('');
const ai = ref<any>({ base_url: '', model: '', has_key: false, daily_cap: 200 }); const aiKey = ref(''); const aiBusy = ref(false);
const TRIGGER: Record<string, string> = { schedule: t('تلقائية'), manual: t('بإيدك'), deploy: t('قبل تحديث') };
const WHERE: Record<string, string> = { local: t('الجهاز'), removable: t('فلاشة'), webdav: t('برّه') };
const cols = [
  { key: 'code', label: t('النسخة') },
  { key: 'started_at', label: t('الوقت'), width: '180px' },
  { key: 'size_bytes', label: t('الحجم'), num: true, align: 'end' as const, width: '110px' },
  { key: 'where', label: t('راحت فين'), width: '220px' },
  { key: 'verified', label: t('التجربة'), width: '150px' },
  { key: 'status', label: t('الحالة'), width: '110px' },
];
const human = (n: number) => {
  const v = Number(n) || 0;
  if (v < 1024) return `${v} B`;
  if (v < 1048576) return `${Math.round(v / 1024)} KB`;
  if (v < 1073741824) return `${(v / 1048576).toFixed(1)} MB`;
  return `${(v / 1073741824).toFixed(2)} GB`;
};
const last = computed(() => (b.value?.items || []).find((x: any) => x.status !== 'running') || null);
const lastTone = computed(() => (!b.value?.settings.enabled ? 'warning' : !last.value ? 'warning' : last.value.status === 'ok' ? 'success' : 'danger'));
const lastTitle = computed(() => (!last.value ? t('لسه مفيش نسخة اتاخدت') : last.value.status === 'ok' ? t('آخر نسخة تمام') : t('آخر نسخة فشلت')));
const lastText = computed(() => {
  if (!b.value?.settings.enabled) return t('النسخ اليومي مقفول. من غيره مفيش نسخة إلا لما تاخدها بإيدك.');
  if (!last.value) return t('شغّل «خد نسخة دلوقتي» مرة عشان تتأكد إن الإعدادات ماشية.');
  const where = (last.value.destinations || []).filter((d: any) => d.ok).map((d: any) => WHERE[d.kind] || d.kind).join('، ');
  const failed = (last.value.destinations || []).filter((d: any) => !d.ok);
  return last.value.status === 'ok'
    ? t('راحت لـ: {0}{1}', [where || '—', failed.length ? t(' · فشلت في: {0}', [failed.map((d: any) => `${WHERE[d.kind] || d.kind} (${d.error || ''})`).join('، ')]) : ''])
    : (last.value.error || failed.map((d: any) => d.error).join('، ') || t('من غير سبب واضح'));
});
const preview = computed(() => (url.value || data.value?.fallback || '').replace(/\/+$/, ''));

async function load() {
  try { data.value = await api.get('/api/v1/platform/settings/public-url'); url.value = data.value.url || ''; }
  catch (e) { toast.error(errText(e)); }
}
async function loadAi() {
  try { ai.value = (await api.get('/api/v1/platform/assistant')).settings; aiKey.value = ''; } catch (e) { toast.error(errText(e)); }
}
async function saveAi() {
  aiBusy.value = true;
  try { ai.value = (await api.put('/api/v1/platform/assistant', { base_url: ai.value.base_url || '', model: ai.value.model || '', api_key: aiKey.value ? aiKey.value : null, daily_cap: Number(ai.value.daily_cap) || 200 })).settings; aiKey.value = ''; toast.success(t('اتحفظ')); }
  catch (e) { toast.error(errText(e)); } finally { aiBusy.value = false; }
}
async function loadBackups() {
  try { b.value = await api.get('/api/v1/platform/backups'); remotePassword.value = ''; passphrase.value = ''; }
  catch (e) { toast.error(errText(e)); }
}
async function saveBackup() {
  savingBackup.value = true;
  try {
    const s2 = b.value.settings;
    const r = await api.put('/api/v1/platform/backups/settings', {
      enabled: s2.enabled, at: s2.at, local_dir: s2.local_dir, keep_local: Number(s2.keep_local) || 0,
      removable: { enabled: s2.removable.enabled, marker: s2.removable.marker, roots: s2.removable.roots, keep: Number(s2.removable.keep) || 0 },
      remote: {
        kind: s2.remote.kind, url: s2.remote.url, user: s2.remote.user, dir: s2.remote.dir,
        keep: Number(s2.remote.keep) || 0, ca_cert: s2.remote.ca_cert || '', pin: s2.remote.pin || '',
        // an empty box means "leave the one you have"; clearing it on purpose is a separate, explicit act
        password: remotePassword.value ? remotePassword.value : null,
      },
      encrypt: s2.encrypt,
      passphrase: passphrase.value ? passphrase.value : null,
    });
    b.value.settings = r.settings; remotePassword.value = ''; passphrase.value = '';
    toast.success(t('اتحفظ'));
    await loadBackups();
  } catch (e) { toast.error(errText(e)); } finally { savingBackup.value = false; }
}
async function testRemote() {
  testing.value = true; testResult.value = null;
  try { testResult.value = await api.post('/api/v1/platform/backups/test', {}); }
  catch (e) { testResult.value = { ok: false, error: errText(e) }; } finally { testing.value = false; }
}
/** Adopting a key is a decision, so it fills the box and waits for a save rather than saving itself. */
function adoptPin() {
  b.value.settings.remote.pin = testResult.value.seen_pin;
  testResult.value = null;
  toast.success(t('اتحطت في الخانة — اضغط حفظ وبعدين جرّب تاني'));
}
async function runNow() {
  running.value = true;
  try {
    const r = await api.post('/api/v1/platform/backups/run', {});
    if (r.status === 'ok') toast.success(t('النسخة اتاخدت'));
    else toast.error(r.error || t('النسخة فشلت'));
    await loadBackups();
  } catch (e) { toast.error(errText(e)); } finally { running.value = false; }
}
async function verify(row: any) {
  verifying.value = row.id;
  try {
    const r = await api.post(`/api/v1/platform/backups/${row.id}/verify`, {});
    if (r.ok) toast.success(t('الاسترجاع اشتغل: {0} جدول', [r.tables]));
    else toast.error(r.error || t('التجربة فشلت'));
    await loadBackups();
  } catch (e) { toast.error(errText(e)); } finally { verifying.value = ''; }
}
async function save() {
  busy.value = true;
  try { data.value = await api.put('/api/v1/platform/settings/public-url', { url: url.value.trim() }); url.value = data.value.url || ''; toast.success(t('اتحفظ')); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
load();
loadBackups();
loadAi();
</script>
<style>
.brand-row{display:flex;gap:18px;align-items:center;flex-wrap:wrap}
.brand-box{width:120px;height:120px;flex:none;border-radius:var(--r-3);border:1px dashed var(--line-strong);display:grid;place-items:center;background:#fff;overflow:hidden}
.brand-box img{width:100%;height:100%;object-fit:contain}
.brand-box .caption{color:#5B6470}  /* the box is white in both themes, so its words are dark in both */
.ui-btn.disabled{opacity:.5;pointer-events:none}
</style>
