<template>
  <UiModal :open="open" :title="$t('معالج الباركود والميزان')" size="lg" @close="$emit('close')">
    <div class="pw">
      <ol class="pw-steps" :aria-label="$t('الخطوات')">
        <li v-for="(s, i) in STEPS" :key="s.key" :class="{ on: i === at, done: i < at }" :aria-current="i === at ? 'step' : undefined">
          <span class="pw-dot"><UiIcon v-if="i < at" name="check" :size="12" /><template v-else>{{ i + 1 }}</template></span><span class="pw-step-name">{{ s.label }}</span>
        </li>
      </ol>
      <div class="pw-body" aria-live="polite">

        <!-- 1. any product -->
        <section v-if="step === 'scan'" class="stack">
          <h3>{{ $t('امسح أي صنف بالقارئ') }}</h3>
          <p class="caption t-2">{{ $t('امسك أي صنف عليه باركود وامسحه. الخانة دي جاهزة، ماتدوسش على حاجة.') }}</p>
          <label class="sw-box" data-wiz-scan>
            <UiIcon name="barcode" :size="22" />
            <input ref="box1" v-model="text" type="text" autocomplete="off" :aria-label="$t('اللي القارئ كتبه')" :placeholder="$t('مستني القارئ…')" @keydown.enter.prevent="readAny" />
          </label>
          <template v-if="first">
            <div class="sw-got"><span class="caption t-3">{{ $t('اللي وصل') }}</span><code class="sw-code">{{ first.raw }}</code><template v-if="first.code !== first.raw"><span class="caption t-3">{{ $t('اتقرا') }}</span><code class="sw-code ok">{{ first.code }}</code></template></div>
            <ul class="sw-checks">
              <li :class="first.read?.scanned ? 'ok' : 'warn'"><UiIcon :name="first.read?.scanned ? 'check' : 'alert'" :size="16" />{{ first.read?.scanned ? $t('ده القارئ: بيكتب بسرعة زي ما المفروض.') : $t('ده شكله اتكتب بالإيد، أو القارئ بطيء. لو هو القارئ، اتأكد إنه متوصل بكابل USB.') }}</li>
              <li v-if="first.read?.scanned" :class="first.read?.enter ? 'ok' : 'warn'"><UiIcon :name="first.read?.enter ? 'check' : 'info'" :size="16" />{{ first.read?.enter ? $t('بيبعت Enter في الآخر، فالصنف بيدخل الفاتورة على طول.') : $t('القارئ مابيبعتش Enter في الآخر. البرنامج بيكمّل المسح لوحده، فمش محتاج تعمل حاجة.') }}</li>
              <li v-if="first.arabic" class="ok"><UiIcon name="check" :size="16" />{{ $t('لغة الكتابة على الجهاز عربي، فالحروف بتوصل عربي. البرنامج بيرجّعها زي ما هي مطبوعة لوحده.') }}</li>
              <li v-if="first.digits" class="ok"><UiIcon name="check" :size="16" />{{ $t('القارئ بيكتب أرقام عربي، والبرنامج بيقراها صح.') }}</li>
              <li v-if="first.product" class="ok"><UiIcon name="check" :size="16" />{{ $t('ده «{0}» بسعر {1}.', [first.product.name, money(first.product.unit_price)]) }}</li>
              <li v-else-if="first.looked" class="info"><UiIcon name="info" :size="16" />{{ $t('الكود ده مش متسجّل على أي صنف لسه. القارئ شغال تمام، والصنف محتاج يتسجّل بالباركود ده من صفحة الأصناف.') }}</li>
            </ul>
          </template>
          <p v-else-if="waited" class="caption t-3">{{ $t('مفيش حاجة وصلت؟ اتأكد إن القارئ متوصل بالجهاز وإن النور بتاعه بيولّع لما تدوس الزرار.') }}</p>
        </section>

        <!-- 2. a code with letters -->
        <section v-else-if="step === 'letters'" class="stack">
          <h3>{{ $t('امسح باركود فيه حروف') }}</h3>
          <p class="caption t-2">{{ $t('امسح الباركود اللي تحت أي إيصال مطبوع من البرنامج (فيه حروف زي INV). ده بيتأكد إن الحروف بتتقري صح حتى لو لغة الجهاز عربي.') }}</p>
          <label class="sw-box" data-wiz-scan>
            <UiIcon name="receipt" :size="22" />
            <input ref="box2" v-model="text" type="text" autocomplete="off" :aria-label="$t('اللي القارئ كتبه')" :placeholder="$t('مستني القارئ…')" @keydown.enter.prevent="readLetters" />
          </label>
          <template v-if="letters">
            <div class="sw-got"><span class="caption t-3">{{ $t('اتقرا') }}</span><code class="sw-code big">{{ letters.code }}</code></div>
            <strong class="pw-q">{{ $t('ده نفس الكلام المكتوب تحت الباركود؟') }}</strong>
            <div class="pw-answers">
              <UiButton variant="primary" icon="check" @click="lettersOk = true; go('scale')">{{ $t('أيوه نفسه') }}</UiButton>
              <UiButton variant="outline" @click="lettersOk = false">{{ $t('لا، مختلف') }}</UiButton>
            </div>
            <UiAlert v-if="lettersOk === false" tone="warning">{{ $t('خلّي لغة الكتابة في ويندوز إنجليزي وقت البيع (Alt + Shift بيبدّل)، وامسح تاني. لو فضل مختلف ابعت صورة الإيصال للدعم.') }}</UiAlert>
          </template>
        </section>

        <!-- 3. a scale? -->
        <section v-else-if="step === 'scale'" class="stack">
          <h3>{{ $t('عندك ميزان بيطبع ورق باركود؟') }}</h3>
          <p class="caption t-2">{{ $t('للأصناف اللي بتتوزن قدام الزبون، زي الخضار والجبن واللحمة: الميزان بيطبع ورقة فيها كود الصنف ووزنه.') }}</p>
          <div class="pw-answers">
            <UiButton variant="primary" icon="scale" @click="startScale">{{ $t('أيوه عندي ميزان') }}</UiButton>
            <UiButton variant="outline" @click="hasScale = false; go('finish')">{{ $t('لا، مفيش ميزان') }}</UiButton>
          </div>
          <UiAlert v-if="weightsOff" tone="warning" :title="$t('البيع بالوزن مقفول')">{{ $t('افتح «البيع بالوزن» من الإدارة في صفحة خصائص النظام، وارجع للمعالج تاني.') }} <router-link v-if="can('settings.manage')" to="/modules" class="link-btn" @click="$emit('close')">{{ $t('افتح خصائص النظام') }}</router-link></UiAlert>
        </section>

        <!-- 3a. a label -->
        <section v-else-if="step === 'label'" class="stack">
          <h3>{{ $t('امسح ورقة من الميزان') }}</h3>
          <p class="caption t-2">{{ $t('وزّن أي صنف على الميزان واطبع الورقة، وبعدين امسحها.') }}</p>
          <label class="sw-box" data-wiz-scan>
            <UiIcon name="scale" :size="22" />
            <input ref="box3" v-model="text" type="text" autocomplete="off" :aria-label="$t('اللي القارئ كتبه')" :placeholder="$t('مستني القارئ…')" @keydown.enter.prevent="readLabel" />
          </label>
          <UiAlert v-if="check && !check.label" tone="warning">{{ $t('ده مش ورق ميزان. باركود ورقة الميزان 13 رقم، وغالبًا بيبدأ بـ 2. امسح ورقة تانية.') }}</UiAlert>
          <template v-if="check && check.label && check.current && check.config.enabled">
            <UiAlert v-if="check.current.product" tone="success" :title="$t('الميزان متظبط')">{{ readText(check.current, check.current.product) }}</UiAlert>
            <UiAlert v-else tone="info">{{ $t('الورقة اتقرت: كود الصنف {0}. مفيش صنف عندك عليه الكود ده لسه.', [check.current.plu]) }}</UiAlert>
          </template>
        </section>

        <!-- 3b. what is printed on it -->
        <section v-else-if="step === 'say'" class="stack">
          <h3>{{ $t('اكتب اللي مكتوب على الورقة') }}</h3>
          <p class="caption t-2">{{ $t('البرنامج مش عارف يقرا الورقة دي لسه. اكتب الوزن أو السعر المطبوع عليها، وهو هيفهم شكلها لوحده.') }}</p>
          <div class="sw-say">
            <div class="vci-chips" role="radiogroup" :aria-label="$t('مكتوب على الورقة')">
              <button type="button" role="radio" class="bk-chip" :class="{ on: sayKind === 'weight' }" :aria-checked="sayKind === 'weight'" @click="sayKind = 'weight'">{{ $t('الوزن بالكيلو') }}</button>
              <button type="button" role="radio" class="bk-chip" :class="{ on: sayKind === 'price' }" :aria-checked="sayKind === 'price'" @click="sayKind = 'price'">{{ $t('السعر بس') }}</button>
            </div>
            <UiField :label="sayKind === 'weight' ? $t('الوزن (مثلًا 0.750)') : $t('السعر (مثلًا 45.50)')" v-slot="x" style="max-width:240px">
              <UiInput :id="x.id" v-model="said" mono inputmode="decimal" @enter="guess" />
            </UiField>
            <div><UiButton variant="primary" icon="sparkle" :loading="busy" :disabled="!saidNum" @click="guess">{{ $t('افهم الورقة') }}</UiButton></div>
          </div>
          <UiAlert v-if="guessed && !guessed.length" tone="warning">{{ $t('مش قادرين نفهم الورقة بالرقم ده. اتأكد إنك كتبته زي ما هو مطبوع، والوزن بالكيلو.') }}</UiAlert>
          <template v-if="best">
            <div class="sw-shape" :aria-label="$t('شكل الورقة')">
              <span class="sw-seg pre"><b>{{ best.prefixes[0] }}</b><small>{{ $t('البداية') }}</small></span>
              <span class="sw-seg plu"><b>{{ best.plu }}</b><small>{{ $t('كود الصنف') }}</small></span>
              <span class="sw-seg val"><b>{{ check?.code.slice(best.prefixes[0].length + best.plu_length, 12) }}</b><small>{{ best.mode === 'weight' ? $t('الوزن') : $t('السعر') }}</small></span>
              <span class="sw-seg chk"><b>{{ check?.code.slice(12) }}</b><small>{{ $t('تحقق') }}</small></span>
            </div>
            <p>{{ $t('الورقة بتبدأ بـ {0}، وبعدها كود الصنف {1} أرقام، وبعده {2} {3} أرقام.', [best.prefixes[0], best.plu_length, best.mode === 'weight' ? $t('الوزن') : $t('السعر'), best.value_length]) }}<template v-if="best.product"> {{ $t('والكود ده بتاع «{0}».', [best.product.name]) }}</template></p>
            <div class="pw-answers">
              <UiButton v-if="can('settings.manage')" variant="primary" icon="check" :loading="busy" @click="useShape">{{ $t('استخدم الإعداد ده') }}</UiButton>
              <UiAlert v-else tone="info">{{ $t('صاحب المحل بس يقدر يحفظ إعداد الميزان.') }}</UiAlert>
            </div>
          </template>
        </section>

        <!-- 3c. which product it is -->
        <section v-else-if="step === 'link'" class="stack">
          <h3>{{ $t('الصنف ده يبقى إيه عندك؟') }}</h3>
          <p class="caption t-2">{{ $t('الميزان بيعرفه بكود {0}. اختار الصنف اللي الكود ده بتاعه، وبعد كده أي ورقة بالكود ده هتدخل الفاتورة على طول.', [linkPlu]) }}</p>
          <UiInput v-model="q" icon="search" :placeholder="$t('اسم الصنف')" @update:model-value="findProducts" />
          <div v-if="found.length" class="sw-list" role="listbox" :aria-label="$t('الأصناف')">
            <button v-for="p in found" :key="p.id" type="button" role="option" class="sw-item" :aria-selected="false" :disabled="busy" @click="link(p)">
              <span class="grow truncate">{{ p.name }}</span><span class="caption t-3 num">{{ money(p.price) }}</span>
            </button>
          </div>
          <p v-else-if="q.trim()" class="caption t-3">{{ $t('مفيش صنف بالاسم ده. ضيفه من صفحة الأصناف كصنف بيتباع بالكيلو، وارجع هنا.') }}</p>
          <UiAlert v-if="!can('product.manage')" tone="info">{{ $t('ربط الصنف بالميزان محتاج صلاحية تعديل الأصناف.') }}</UiAlert>
        </section>

        <!-- 4. done -->
        <section v-else-if="step === 'finish'" class="stack">
          <h3>{{ $t('خلّصنا') }}</h3>
          <dl class="pw-sum">
            <dt>{{ $t('القارئ') }}</dt><dd>{{ !first ? $t('ماتجرّبش') : first.read?.scanned ? $t('شغال') : $t('بطيء أو اتكتب بالإيد') }}</dd>
            <dt>{{ $t('Enter') }}</dt><dd>{{ !first?.read?.scanned ? '—' : first.read.enter ? $t('بيبعته') : $t('البرنامج بيكمّل لوحده') }}</dd>
            <dt>{{ $t('الحروف') }}</dt><dd>{{ lettersOk === true ? $t('بتتقري صح') : lettersOk === false ? $t('مختلفة: خلّي لغة الكتابة إنجليزي') : first?.arabic ? $t('لغة الجهاز عربي، والبرنامج بيصلّحها') : $t('ماتجرّبتش') }}</dd>
            <dt>{{ $t('الميزان') }}</dt><dd>{{ hasScale === false ? $t('مفيش') : scaleDone ? $t('متظبط') : hasScale ? $t('محتاج يكمّل') : $t('ماتجرّبش') }}</dd>
          </dl>
          <UiSwitch v-model="devices.scan_auto_enter" :label="$t('كمّل المسح لوحده لو القارئ مابيبعتش Enter')" :hint="$t('على الجهاز ده بس')" />
        </section>
      </div>
    </div>
    <template #footer>
      <UiButton v-if="at > 0" variant="ghost" :icon="isRtl ? 'chevron-right' : 'chevron-left'" @click="back">{{ $t('رجوع') }}</UiButton>
      <div class="grow"></div>
      <UiButton v-if="step === 'scan' && first" variant="outline" icon="refresh" @click="again">{{ $t('امسح تاني') }}</UiButton>
      <UiButton v-if="step === 'scan'" :variant="first ? 'primary' : 'outline'" @click="go('letters')">{{ first ? $t('التالي') : $t('تخطّى') }}</UiButton>
      <UiButton v-if="step === 'letters'" variant="outline" @click="go('scale')">{{ $t('تخطّى') }}</UiButton>
      <UiButton v-if="step === 'label' && check?.label && check.current?.product && check.config.enabled" variant="primary" @click="scaleDone = true; go('finish')">{{ $t('التالي') }}</UiButton>
      <UiButton v-if="step === 'label' && check?.label && check.current && !check.current.product && check.config.enabled && can('product.manage')" variant="primary" @click="linkPlu = check.current.plu; go('link')">{{ $t('اربطه بصنف') }}</UiButton>
      <UiButton v-if="step === 'finish'" variant="primary" icon="check" @click="$emit('close')">{{ $t('تمام') }}</UiButton>
    </template>
  </UiModal>
</template>
<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { UiAlert, UiButton, UiField, UiIcon, UiInput, UiModal, UiSwitch, fmtMoney, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { isRtl, t } from '../../i18n';
import { can, hasModule, me } from '../session';
import { devices } from '../devices';
import { cleanScan, fromArabicLayout, latinDigits, watchScans, type ScanRead } from '../pos/scanner';
import '../wizard.css';
import '../bookings.css';

/**
 * Setting up the barcode scanner and the shop's scale, each step answered by scanning something real: any product (is it the
 * scanner, does it send Enter, is Windows set to Arabic, is the code known), a code with letters (a receipt), and a scale label —
 * read with the store's setting, or, when the setting cannot read it, worked out from the weight or price printed on it, then
 * tied to the product the scale knows by that code.
 */
const props = defineProps<{ open: boolean }>();
defineEmits<{ (e: 'close'): void }>();

type Step = 'scan' | 'letters' | 'scale' | 'label' | 'say' | 'link' | 'finish';
const STEPS = [{ key: 'scan', label: t('القارئ') }, { key: 'letters', label: t('الحروف') }, { key: 'scale', label: t('الميزان') }, { key: 'finish', label: t('خلاص') }];
const PARENT: Record<Step, string> = { scan: 'scan', letters: 'letters', scale: 'scale', label: 'scale', say: 'scale', link: 'scale', finish: 'finish' };
const step = ref<Step>('scan'); const trail: Step[] = [];
const at = computed(() => STEPS.findIndex((s) => s.key === PARENT[step.value]));
function go(s: Step) { trail.push(step.value); step.value = s; text.value = ''; focusBox(); }
function back() { step.value = trail.pop() || 'scan'; text.value = ''; focusBox(); }
const money = (n: number) => fmtMoney(n, me.value?.tenant.currency || 'EGP');

/* ---------------------------------------------------------------- the scanner, watched */
const text = ref(''); const busy = ref(false);
const box1 = ref<HTMLInputElement | null>(null); const box2 = ref<HTMLInputElement | null>(null); const box3 = ref<HTMLInputElement | null>(null);
let watcher: ReturnType<typeof watchScans> | null = null;
// after the dialog has put its own focus on its close button: a scanner types wherever the focus is
function focusBox() { nextTick(() => setTimeout(() => (box1.value || box2.value || box3.value)?.focus(), 80)); }

type First = { raw: string; code: string; read: ScanRead | null; arabic: boolean; digits: boolean; product: any; looked: boolean };
const first = ref<First | null>(null); const waited = ref(false); let waitTimer: ReturnType<typeof setTimeout> | null = null;
async function readAny() {
  const raw = text.value.trim(); if (!raw) return;
  const read = watcher?.take() || null;
  const code = cleanScan(raw, true);
  first.value = { raw, code, read, arabic: !!fromArabicLayout(raw) && /[^\d٠-٩۰-۹]/.test(raw), digits: latinDigits(raw) !== raw, product: null, looked: false };
  text.value = '';
  try { const hit = await api.get('/api/v1/catalog/scan' + qs({ code })); first.value.product = hit; } catch { /* not known: said below */ }
  first.value.looked = true;
}
function again() { first.value = null; text.value = ''; focusBox(); }

const letters = ref<{ raw: string; code: string } | null>(null); const lettersOk = ref<boolean | null>(null);
function readLetters() {
  const raw = text.value.trim(); if (!raw) return;
  watcher?.take();
  letters.value = { raw, code: cleanScan(raw, true) }; lettersOk.value = null; text.value = '';
}

/* ---------------------------------------------------------------- the scale */
const hasScale = ref<boolean | null>(null); const scaleDone = ref(false); const weightsOff = ref(false);
const check = ref<any>(null);
function startScale() {
  hasScale.value = true;
  weightsOff.value = !hasModule('weights');
  if (!weightsOff.value) go('label');
}
async function readLabel() {
  const raw = text.value.trim(); if (!raw) return;
  watcher?.take(); text.value = '';
  try {
    check.value = await api.get('/api/v1/catalog/scale-check' + qs({ code: cleanScan(raw, true) }));
    // read, but not with this store's setting (or the setting is off): what is printed on the label tells the layout
    if (check.value.label && (!check.value.config.enabled || !check.value.current)) go('say');
    else if (check.value.label && check.value.current?.product) scaleDone.value = true;
  } catch (e) { toast.error(errText(e)); }
}
const readText = (r: any, p: any) => r.mode === 'weight'
  ? t('«{0}»: {1} كجم = {2}', [p.name, r.value.toFixed(3), money(Math.round(r.value * p.price * 100) / 100)])
  : t('«{0}»: بسعر {1}', [p.name, money(r.value)]);

const sayKind = ref<'weight' | 'price'>('weight'); const said = ref('');
const saidNum = computed(() => { const n = Number(latinDigits(said.value).replace(/[,،]/g, '.')); return Number.isFinite(n) && n > 0 ? n : 0; });
const guessed = ref<any[] | null>(null);
const best = computed(() => guessed.value?.[0] || null);
async function guess() {
  if (!saidNum.value || !check.value) return;
  busy.value = true;
  try {
    const r = await api.get('/api/v1/catalog/scale-check' + qs({ code: check.value.code, [sayKind.value]: saidNum.value }));
    guessed.value = r.candidates;
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
async function useShape() {
  const b = best.value; if (!b) return;
  busy.value = true;
  try {
    const meta = await api.get('/api/v1/catalog/meta');
    const cur = meta.settings.scale;
    // the prefixes the store already reads stay, as long as they are the same length as this label's
    const prefixes = [...new Set([...(cur.prefixes || []).filter((p: string) => p.length === b.prefixes[0].length && b.prefixes[0].length + b.plu_length + b.value_length + 1 === 13), b.prefixes[0]])];
    await api.put('/api/v1/catalog/settings', { share_global: meta.settings.share_global, product_fields: meta.settings.product_fields || [],
      scale: { enabled: true, prefixes, plu_length: b.plu_length, value_length: b.value_length, mode: b.mode } });
    toast.success(t('إعداد الميزان اتحفظ'));
    if (b.product) { scaleDone.value = true; check.value = await api.get('/api/v1/catalog/scale-check' + qs({ code: check.value.code })); step.value = 'label'; }
    else { linkPlu.value = b.plu; go('link'); }
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}

const linkPlu = ref(''); const q = ref(''); const found = ref<any[]>([]); let qt: ReturnType<typeof setTimeout> | null = null;
function findProducts() {
  if (qt) clearTimeout(qt);
  qt = setTimeout(async () => {
    if (!q.value.trim()) { found.value = []; return; }
    try { const r = await api.get('/api/v1/products' + qs({ q: q.value.trim(), limit: 8 })); found.value = (r.items || r).slice(0, 8).map((p: any) => ({ id: p.id, name: p.name, price: Number(p.price ?? p.default_price ?? 0) })); }
    catch { found.value = []; }
  }, 250);
}
async function link(p: any) {
  busy.value = true;
  try {
    await api.put(`/api/v1/products/${p.id}/scale-plu`, { plu: linkPlu.value });
    toast.success(t('«{0}» اتربط بكود الميزان {1}', [p.name, linkPlu.value]));
    check.value = await api.get('/api/v1/catalog/scale-check' + qs({ code: check.value.code }));
    scaleDone.value = !!check.value.current?.product;
    trail.push('link'); step.value = 'label';
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}

watch(() => props.open, (v) => {
  if (!v) { watcher?.stop(); watcher = null; return; }
  step.value = 'scan'; trail.length = 0; text.value = ''; first.value = null; letters.value = null; lettersOk.value = null;
  hasScale.value = null; scaleDone.value = false; weightsOff.value = false; check.value = null; guessed.value = null; said.value = ''; q.value = ''; found.value = [];
  watcher = watchScans({ autoEnter: () => true, selector: '[data-wiz-scan]' });
  waited.value = false; if (waitTimer) clearTimeout(waitTimer); waitTimer = setTimeout(() => (waited.value = !first.value), 12000);
  focusBox();
}, { immediate: true });
onBeforeUnmount(() => { watcher?.stop(); if (waitTimer) clearTimeout(waitTimer); if (qt) clearTimeout(qt); });
</script>
<style>
.sw-box{display:flex;align-items:center;gap:12px;height:60px;padding:0 16px;border:2px solid var(--brand);border-radius:var(--r-2);background:var(--tile);color:var(--brand-text)}
.sw-box input{flex:1;min-width:0;border:0;outline:none;background:transparent;color:var(--ink);font-size:18px;font-family:var(--mono);direction:ltr;text-align:left}
.sw-box input:placeholder-shown{font-family:var(--font);direction:rtl;text-align:right}
.sw-box:focus-within{box-shadow:0 0 0 3px var(--brand-ring)}
.sw-got{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.sw-code{font-family:var(--mono);font-size:15px;padding:4px 10px;border-radius:var(--r-1);background:var(--tile-2);direction:ltr;unicode-bidi:isolate;overflow-wrap:anywhere}
.sw-code.ok{background:var(--ok-soft);color:var(--ok)}
.sw-code.big{font-size:22px;padding:8px 14px}
.sw-checks{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px}
.sw-checks li{display:flex;align-items:flex-start;gap:8px;line-height:1.6}
.sw-checks li .ui-icon{flex:none;margin-top:4px}
.sw-checks li.ok .ui-icon{color:var(--ok)} .sw-checks li.warn .ui-icon{color:var(--warn)} .sw-checks li.info .ui-icon{color:var(--brand-text)}
.sw-say{display:flex;flex-direction:column;gap:12px}
.sw-shape{display:flex;gap:6px;direction:ltr;flex-wrap:wrap}
.sw-seg{display:flex;flex-direction:column;align-items:center;gap:2px;padding:8px 12px;border-radius:var(--r-2);border:1.5px solid var(--line-strong);min-width:64px}
.sw-seg b{font-family:var(--mono);font-size:18px;letter-spacing:.06em}
.sw-seg small{font-size:11px;color:var(--ink-3)}
.sw-seg.plu{border-color:var(--brand);background:var(--brand-soft)} .sw-seg.val{border-color:var(--ok);background:var(--ok-soft)}
.sw-list{display:flex;flex-direction:column;gap:4px;max-height:280px;overflow:auto}
.sw-item{display:flex;align-items:center;gap:12px;min-height:44px;padding:8px 12px;border:1px solid var(--line);border-radius:var(--r-2);background:var(--tile);text-align:start;color:var(--ink)}
.sw-item:hover:not(:disabled){border-color:var(--brand);background:var(--brand-soft)}
</style>
