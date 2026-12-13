<template>
  <UiModal :open="open" :title="$t('معالج الطابعة والدرج')" size="lg" @close="$emit('close')">
    <div class="pw">
      <ol class="pw-steps" :aria-label="$t('الخطوات')">
        <li v-for="(s, i) in STEPS" :key="s.key" :class="{ on: i === at, done: i < at }" :aria-current="i === at ? 'step' : undefined">
          <span class="pw-dot"><UiIcon v-if="i < at" name="check" :size="12" /><template v-else>{{ i + 1 }}</template></span><span class="pw-step-name">{{ s.label }}</span>
        </li>
      </ol>
      <div class="pw-body" aria-live="polite">

        <!-- 1. which printer -->
        <section v-if="step === 'pick'" class="stack">
          <h3>{{ $t('اختار طابعة الإيصالات') }}</h3>
          <p class="caption t-3">{{ $t('دي الطابعات اللي ويندوز شايفها على الجهاز ده.') }}</p>
          <UiSkeleton v-if="loading" :lines="4" />
          <UiAlert v-else-if="listErr" tone="danger">{{ listErr }}</UiAlert>
          <template v-else-if="receiptPrinters.length || otherPrinters.length">
            <div class="pw-list" role="radiogroup" :aria-label="$t('الطابعة')">
              <button v-for="p in [...receiptPrinters, ...otherPrinters]" :key="p.name" type="button" role="radio" class="pw-printer" :class="{ on: d.name === p.name }" :aria-checked="d.name === p.name" @click="pick(p)">
                <UiIcon name="printer" :size="22" />
                <span class="grow stack" style="gap:2px;min-width:0">
                  <strong class="sm pw-name">{{ p.name }}</strong>
                  <span class="caption t-3 pw-name">{{ p.driver }}</span>
                </span>
                <span class="stack pw-tags">
                  <UiBadge v-if="looksThermal(p)" tone="primary">{{ $t('طابعة إيصالات') }}</UiBadge>
                  <UiBadge :tone="health(p).tone" dot>{{ health(p).label }}</UiBadge>
                </span>
              </button>
            </div>
            <UiAlert v-if="picked && !looksThermal(picked)" tone="info">{{ $t('مش عارفين نوع الطابعة دي من اسمها، فهنطبع عليها عن طريق درايفر ويندوز، زي صفحة التجربة بتاعة ويندوز بالظبط. لو هي طابعة إيصالات حرارية وعايز تقطع الورق وتفتح الدرج، تقدر تجرّب «مباشر» في الخطوة الجاية.') }}</UiAlert>
            <p v-if="virtualCount" class="caption t-3">{{ $t('الطابعات اللي مش ورق (زي Microsoft Print to PDF) مخفية هنا.') }}</p>
          </template>
          <div v-else class="pw-empty stack">
            <strong>{{ $t('مفيش طابعة على الجهاز ده') }}</strong>
            <ol class="pw-howto">
              <li>{{ $t('وصّل الطابعة بالجهاز بكابل USB وشغّلها.') }}</li>
              <li>{{ $t('سطّب الدرايفر اللي جاي معاها (من الـ CD أو من موقع الشركة).') }}</li>
              <li>{{ $t('دوس «دوّر تاني».') }}</li>
            </ol>
          </div>
        </section>

        <!-- 2. the paper -->
        <section v-else-if="step === 'paper'" class="stack">
          <h3>{{ $t('الورق اللي في الطابعة مقاسه كام؟') }}</h3>
          <div class="pw-cards two" role="radiogroup" :aria-label="$t('مقاس الورق')">
            <button type="button" role="radio" class="pw-card" :class="{ on: d.width === 80 }" :aria-checked="d.width === 80" @click="d.width = 80">
              <span class="pw-roll w80" aria-hidden="true"></span><strong>{{ $t('رول ٨٠ مم') }}</strong><span class="caption t-3">{{ $t('الأشهر. عرضه حوالي 8 سم.') }}</span>
            </button>
            <button type="button" role="radio" class="pw-card" :class="{ on: d.width === 58 && !d.a4 }" :aria-checked="d.width === 58 && !d.a4" @click="d.width = 58; d.a4 = false">
              <span class="pw-roll w58" aria-hidden="true"></span><strong>{{ $t('رول ٥٨ مم') }}</strong><span class="caption t-3">{{ $t('الصغير. عرضه حوالي 6 سم.') }}</span>
            </button>
            <button v-if="d.via === 'driver'" type="button" role="radio" class="pw-card" :class="{ on: d.a4 }" :aria-checked="d.a4" @click="d.a4 = true">
              <span class="pw-roll w80" aria-hidden="true"></span><strong>{{ $t('ورقة A4') }}</strong><span class="caption t-3">{{ $t('طابعة مكتب عادية.') }}</span>
            </button>
          </div>
          <h3>{{ $t('نطبع عليها إزاي؟') }}</h3>
          <div class="pw-cards two" role="radiogroup" :aria-label="$t('طريقة الطباعة')">
            <button type="button" role="radio" class="pw-card" :class="{ on: d.via === 'driver' }" :aria-checked="d.via === 'driver'" @click="d.via = 'driver'">
              <strong>{{ $t('عن طريق درايفر ويندوز') }}</strong><span class="caption t-3">{{ $t('زي صفحة التجربة بتاعة ويندوز. بتشتغل مع أي طابعة.') }}</span>
            </button>
            <button type="button" role="radio" class="pw-card" :class="{ on: d.via === 'escpos' }" :aria-checked="d.via === 'escpos'" @click="d.via = 'escpos'; d.a4 = false">
              <strong>{{ $t('مباشر (ESC/POS)') }}</strong><span class="caption t-3">{{ $t('للطابعات الحرارية بس: أسرع، وبتقطع الورق وتفتح الدرج.') }}</span>
            </button>
          </div>
        </section>

        <!-- 3. the test page -->
        <section v-else-if="step === 'test'" class="stack">
          <h3>{{ $t('يلا نجرّب') }}</h3>
          <p>{{ $t('هنطبع ورقة تجربة صغيرة على «{0}». بص على الطابعة.', [d.name]) }}</p>
          <p class="caption t-3">{{ d.via === 'driver' ? $t('الطريقة: عن طريق درايفر ويندوز') : $t('الطريقة: مباشر (ESC/POS)') }}</p>
          <div><UiButton :variant="sent || (sendErr && d.via === 'escpos') ? 'outline' : 'primary'" icon="printer" :loading="sending" @click="printTest">{{ sent ? $t('اطبعها تاني') : $t('اطبع ورقة التجربة') }}</UiButton></div>
          <UiAlert v-if="sendErr" tone="danger">{{ sendErr }}</UiAlert>
          <div v-if="sendErr && d.via === 'escpos'"><UiButton variant="primary" icon="printer" :loading="sending" @click="useDriver">{{ $t('جرّب عن طريق درايفر ويندوز') }}</UiButton></div>
          <template v-if="sent && !sendErr">
            <strong class="pw-q">{{ $t('طلعت ورقة من الطابعة؟') }}</strong>
            <div class="pw-answers">
              <UiButton variant="primary" icon="check" @click="go('look')">{{ $t('أيوه طلعت') }}</UiButton>
              <UiButton variant="outline" @click="go('nopaper')">{{ $t('لا، ماطلعش حاجة') }}</UiButton>
            </div>
          </template>
        </section>

        <!-- 3b. nothing came out -->
        <section v-else-if="step === 'nopaper'" class="stack">
          <h3>{{ $t('ماطلعش حاجة؟ جرّب دول بالترتيب') }}</h3>
          <UiAlert v-if="stuck" tone="warning">{{ stuckText }}</UiAlert>
          <ol class="pw-howto">
            <li>{{ $t('الطابعة شغالة والنور بتاعها منوّر.') }}</li>
            <li>{{ $t('فيها ورق، والغطا مقفول كويس.') }}</li>
            <li>{{ $t('كابل الطابعة داخل في الجهاز وفي الطابعة. شيله ورجّعه.') }}</li>
            <li>{{ $t('لو في ورق قديم مستني في ويندوز: الإعدادات ← الطابعات ← الطابعة دي ← افتح قائمة الانتظار، وامسحه.') }}</li>
          </ol>
          <UiAlert v-if="d.via === 'escpos'" tone="info">{{ $t('لو صفحة التجربة بتاعة ويندوز بتطبع عادي، يبقى الطابعة دي مش بتفهم الطباعة المباشرة. اطبع عن طريق درايفر ويندوز.') }}</UiAlert>
          <div class="pw-answers">
            <UiButton v-if="d.via === 'escpos'" variant="primary" icon="printer" :loading="sending" @click="useDriver">{{ $t('جرّب عن طريق درايفر ويندوز') }}</UiButton>
            <UiButton :variant="d.via === 'escpos' ? 'outline' : 'primary'" icon="printer" :loading="sending" @click="retryTest">{{ $t('اطبع تاني') }}</UiButton>
            <UiButton variant="outline" @click="go('pick')">{{ $t('اختار طابعة تانية') }}</UiButton>
          </div>
          <UiAlert v-if="sendErr" tone="danger">{{ sendErr }}</UiAlert>
        </section>

        <!-- 4. how it looks -->
        <section v-else-if="step === 'look'" class="stack">
          <h3>{{ $t('الورقة طالعة شكلها إيه؟') }}</h3>
          <UiAlert v-if="fixNote" :tone="fixNote.tone">{{ fixNote.text }}</UiAlert>
          <div class="pw-cards" role="group" :aria-label="$t('شكل الورقة')">
            <button v-for="o in LOOKS" :key="o.key" type="button" class="pw-card row-card" :disabled="sending" @click="look(o.key)">
              <UiIcon :name="o.icon" :size="22" /><span class="stack" style="gap:2px"><strong class="sm">{{ o.label }}</strong><span class="caption t-3">{{ o.hint }}</span></span>
            </button>
          </div>
          <UiAlert v-if="sendErr" tone="danger">{{ sendErr }}</UiAlert>
        </section>

        <!-- 5. the cut -->
        <section v-else-if="step === 'cut'" class="stack">
          <h3>{{ $t('الطابعة قطعت الورقة لوحدها؟') }}</h3>
          <p class="caption t-3">{{ $t('أغلب طابعات ٨٠ مم فيها قطّاعة. لو الورقة فضلت متعلّقة في الرول، يبقى مافيهاش.') }}</p>
          <div class="pw-answers">
            <UiButton variant="primary" icon="scissors" @click="setCut(true)">{{ $t('أيوه قطعتها') }}</UiButton>
            <UiButton variant="outline" @click="setCut(false)">{{ $t('لا، مافيهاش قطّاعة') }}</UiButton>
          </div>
        </section>

        <!-- 6. the drawer -->
        <section v-else-if="step === 'drawer'" class="stack">
          <h3>{{ $t('فيه درج فلوس متوصل بالطابعة؟') }}</h3>
          <p class="caption t-3">{{ $t('الدرج بيتوصل في الطابعة نفسها بسلك صغير شبه سلك التليفون، في مدخل مكتوب جنبه DK أو Drawer.') }}</p>
          <div class="pw-answers">
            <UiButton variant="primary" icon="wallet" @click="d.drawer = true; kickTry = 0; kicked = false; go('kick')">{{ $t('أيوه فيه درج') }}</UiButton>
            <UiButton variant="outline" @click="d.drawer = false; go('finish')">{{ $t('مفيش درج') }}</UiButton>
          </div>
        </section>

        <!-- 6b. open it -->
        <section v-else-if="step === 'kick'" class="stack">
          <h3>{{ $t('يلا نفتح الدرج') }}</h3>
          <template v-if="kickTry < KICKS.length">
            <p>{{ $t('دوس الزرار واسمع صوت الدرج وهو بيفتح.') }} <span v-if="kickTry > 0" class="t-3">{{ $t('دي الطريقة {0} من {1}.', [kickTry + 1, KICKS.length]) }}</span></p>
            <div><UiButton :variant="kicked ? 'outline' : 'primary'" icon="wallet" :loading="sending" @click="kick">{{ $t('افتح الدرج') }}</UiButton></div>
            <UiAlert v-if="sendErr" tone="danger">{{ sendErr }}</UiAlert>
            <template v-if="kicked && !sendErr">
              <strong class="pw-q">{{ $t('الدرج اتفتح؟') }}</strong>
              <div class="pw-answers">
                <UiButton variant="primary" icon="check" @click="drawerWorks">{{ $t('أيوه اتفتح') }}</UiButton>
                <UiButton variant="outline" @click="kickTry++; kicked = false">{{ $t('لا، ماتفتحش') }}</UiButton>
              </div>
            </template>
          </template>
          <template v-else>
            <UiAlert tone="warning" :title="$t('الدرج ماتفتحش بأي طريقة')">
              <ul class="pw-tips">
                <li>{{ $t('اتأكد إن سلك الدرج داخل في الطابعة، مش في الجهاز.') }}</li>
                <li>{{ $t('اتأكد إن الدرج مش مقفول بالمفتاح.') }}</li>
                <li>{{ $t('بعض الأدراج محتاجة طابعة بتدّي كهربا 24 فولت. اسأل اللي باعهولك.') }}</li>
              </ul>
            </UiAlert>
            <div class="pw-answers">
              <UiButton variant="primary" icon="refresh" @click="kickTry = 0; kicked = false">{{ $t('جرّب من الأول') }}</UiButton>
              <UiButton variant="outline" @click="d.drawer = false; go('finish')">{{ $t('كمّل من غير الدرج') }}</UiButton>
            </div>
          </template>
        </section>

        <!-- 7. done -->
        <section v-else-if="step === 'finish'" class="stack">
          <h3>{{ $t('كده الطابعة جاهزة') }}</h3>
          <dl class="pw-sum">
            <dt>{{ $t('الطابعة') }}</dt><dd>{{ d.name }}</dd>
            <dt>{{ $t('الطريقة') }}</dt><dd>{{ d.via === 'driver' ? $t('عن طريق درايفر ويندوز') : $t('مباشر (ESC/POS)') }}</dd>
            <dt>{{ $t('الورق') }}</dt><dd>{{ d.a4 ? $t('ورقة A4') : d.width === 80 ? $t('رول ٨٠ مم') : $t('رول ٥٨ مم') }}<template v-if="d.narrow"> · {{ $t('أضيق شوية') }}</template><template v-if="d.raster === 'columns'"> · {{ $t('طريقة الطابعات القديمة') }}</template><template v-if="d.dark"> · {{ $t('أغمق') }}</template></dd>
            <dt>{{ $t('القطع') }}</dt><dd>{{ d.via === 'driver' ? $t('من إعدادات درايفر الطابعة') : d.cut ? $t('بتقطع الورقة لوحدها') : $t('من غير قطع') }}</dd>
            <dt>{{ $t('الدرج') }}</dt><dd>{{ d.drawer ? $t('بيفتح من الطابعة') : $t('مفيش درج') }}</dd>
          </dl>
          <UiSwitch v-model="d.auto_print" :label="$t('اطبع الإيصال لوحده بعد كل فاتورة')" />
          <UiSwitch v-if="d.drawer" v-model="d.open_on_cash" :label="$t('افتح الدرج لوحده لما الدفع يكون كاش')" />
        </section>
      </div>
    </div>
    <template #footer>
      <UiButton v-if="at > 0" variant="ghost" :icon="isRtl ? 'chevron-right' : 'chevron-left'" @click="back">{{ $t('رجوع') }}</UiButton>
      <div class="grow"></div>
      <UiButton v-if="step === 'pick'" variant="outline" icon="refresh" :loading="loading" @click="load">{{ $t('دوّر تاني') }}</UiButton>
      <UiButton v-if="step === 'pick'" variant="primary" :disabled="!picked" @click="go('paper')">{{ $t('التالي') }}</UiButton>
      <UiButton v-if="step === 'paper'" variant="primary" @click="sent = false; sendErr = ''; go('test')">{{ $t('التالي') }}</UiButton>
      <UiButton v-if="step === 'finish'" variant="primary" icon="check" @click="finish">{{ $t('احفظ وخلّصنا') }}</UiButton>
    </template>
  </UiModal>
</template>
<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue';
import { UiAlert, UiBadge, UiButton, UiIcon, UiModal, UiSkeleton, UiSwitch, toast } from '../../ui';
import { errText } from '../../api';
import { isRtl, t } from '../../i18n';
import { me } from '../session';
import { devices, send, windowsPrinters, paperPx, printPicture, rollMm, type WinPrinter } from '../devices';
import { INIT, FEED_CUT, KICK, raster, rasterColumns, concat } from '../escpos';
import { drawTestPage, printDriverTest } from '../printing';
import '../wizard.css';

/**
 * Setting up the receipt printer and the cash drawer on the shop's PC, one question at a time, each one answered by looking at the
 * printer: which printer, which paper, a test page («طلعت؟» «شكلها إيه؟» with a fix for each wrong look), the cut, and the drawer
 * (three ways to open it, tried one after the other). Nothing is saved until the last step.
 */
const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{ (e: 'close'): void; (e: 'done'): void }>();

type Step = 'pick' | 'paper' | 'test' | 'nopaper' | 'look' | 'cut' | 'drawer' | 'kick' | 'finish';
const STEPS = [
  { key: 'pick', label: t('الطابعة') }, { key: 'paper', label: t('الورق') }, { key: 'test', label: t('التجربة') },
  { key: 'cut', label: t('القطع') }, { key: 'drawer', label: t('الدرج') }, { key: 'finish', label: t('خلاص') },
];
const PARENT: Record<Step, string> = { pick: 'pick', paper: 'paper', test: 'test', nopaper: 'test', look: 'test', cut: 'cut', drawer: 'drawer', kick: 'drawer', finish: 'finish' };
const step = ref<Step>('pick');
const at = computed(() => STEPS.findIndex((s) => s.key === PARENT[step.value]));
const trail: Step[] = [];
function go(s: Step) { trail.push(step.value); step.value = s; sendErr.value = ''; }
function back() { step.value = trail.pop() || 'pick'; sendErr.value = ''; }

const d = reactive({ name: '', via: 'driver' as 'driver' | 'escpos', a4: false, width: 80 as 58 | 80, narrow: false, raster: 'block' as 'block' | 'columns', dark: false, cut: true, drawer: false, pin: 2 as 0 | 2 | 5, long: false, auto_print: true, open_on_cash: true });

/* ---------------------------------------------------------------- the printers */
const list = ref<WinPrinter[]>([]); const loading = ref(false); const listErr = ref('');
const VIRTUAL = /pdf|xps|onenote|one note|fax|document writer|anydesk|teamviewer|snagit|send to/i;
const THERMAL = /pos|receipt|thermal|xp-|xp\d|xprinter|tm-|tm_|rongta|rp\d|sewoo|bixolon|srp|tsp|star |citizen|ct-s|gprinter|gp-|hprt|zjiang|zj-|sprt|jolimark|posiflex|sunmi|munbyn|itpp|80 ?mm|58 ?mm|text only/i;
const looksThermal = (p: WinPrinter) => THERMAL.test(`${p.name} ${p.driver}`);
const real = computed(() => list.value.filter((p) => !VIRTUAL.test(`${p.name} ${p.driver} ${p.port}`)));
const receiptPrinters = computed(() => real.value.filter(looksThermal));
const otherPrinters = computed(() => real.value.filter((p) => !looksThermal(p)));
const virtualCount = computed(() => list.value.length - real.value.length);
const picked = computed(() => list.value.find((p) => p.name === d.name) || null);
function health(p: WinPrinter): { tone: 'success' | 'warning' | 'danger'; label: string } {
  if (p.offline) return { tone: 'danger', label: t('مش متوصلة') };
  if (p.paper) return { tone: 'danger', label: t('الورق خلص أو اتزنق') };
  if (p.paused) return { tone: 'warning', label: t('واقفة مؤقتًا') };
  if (p.problem) return { tone: 'warning', label: t('فيها مشكلة') };
  if (p.jobs > 0) return { tone: 'warning', label: t('فيها {0} ورقة مستنية', [p.jobs]) };
  return { tone: 'success', label: t('جاهزة') };
}
async function load() {
  loading.value = true; listErr.value = '';
  try {
    list.value = await windowsPrinters();
    if (!list.value.some((p) => p.name === d.name)) {
      // the one this PC already uses, or the only receipt printer there is
      d.name = receiptPrinters.value.length === 1 ? receiptPrinters.value[0].name : '';
      if (d.name && picked.value) pick(picked.value);
    }
  } catch (e) { listErr.value = errText(e); } finally { loading.value = false; }
}
/**
 * A printer known by its name as a receipt printer starts on ESC/POS (cuts, drawer); any other — an unknown make, a label printer, a
 * laser — through its own Windows driver, the road its Windows test page takes. ESC/POS is never sent to a printer we do not know
 * unless the person chooses it.
 */
function pick(p: WinPrinter) { d.name = p.name; d.width = /58/.test(`${p.name} ${p.driver}`) ? 58 : 80; d.via = looksThermal(p) ? 'escpos' : 'driver'; d.a4 = false; }
const paperKey = () => (d.a4 ? 'a4' : d.width === 58 ? 'r58' : 'r80') as 'a4' | 'r58' | 'r80';
/** ESC/POS did not make it to paper: the same test through the driver. */
async function useDriver() { d.via = 'driver'; sent.value = false; if (step.value !== 'test') { trail.push(step.value); step.value = 'test'; } await printTest(); }

/* ---------------------------------------------------------------- the test page */
const sending = ref(false); const sendErr = ref(''); const sent = ref(false); const stuck = ref<WinPrinter | null>(null);
let qTimer: ReturnType<typeof setTimeout> | null = null;
async function printTest() {
  sending.value = true; sendErr.value = ''; stuck.value = null;
  try {
    if (d.via === 'driver') {
      // a roll: the test page drawn here, through the driver as a picture; a sheet: the system's test page
      if (d.a4) await printDriverTest({ printer: d.name, paper: 'a4', driver: picked.value?.driver, port: picked.value?.port });
      else await printPicture(drawTestPage(paperPx(d.width, false), me.value?.tenant.name || ''), { printer: d.name, widthMm: rollMm(paperKey()), title: t('ورقة تجربة') });
    } else {
      const page = drawTestPage(paperPx(d.width, d.narrow), me.value?.tenant.name || '');
      const ink = d.dark ? 190 : 150;
      await send(concat(INIT, d.raster === 'columns' ? rasterColumns(page, ink) : raster(page, ink), FEED_CUT(d.cut)), { printer: d.name });
    }
    sent.value = true;
    // a page still in Windows' queue a few seconds later never reached the paper: say why, if Windows knows
    if (qTimer) clearTimeout(qTimer);
    qTimer = setTimeout(async () => {
      try { const p = (await windowsPrinters()).find((x) => x.name === d.name); if (p && (p.jobs > 0 || p.offline || p.paper || p.paused || p.problem)) stuck.value = p; } catch { /* only a hint */ }
    }, 6000);
  } catch (e) { sendErr.value = errText(e); } finally { sending.value = false; }
}
const stuckText = computed(() => {
  const p = stuck.value; if (!p) return '';
  if (p.offline) return t('ويندوز شايف الطابعة دي مش متوصلة. اتأكد من الكابل والكهربا، أو اقفلها وافتحها تاني.');
  if (p.paper) return t('ويندوز بيقول الورق خلص أو اتزنق. افتح الغطا وظبّط الرول.');
  if (p.paused) return t('الطابعة دي واقفة مؤقتًا في ويندوز. من الإعدادات ← الطابعات افتحها ودوس «استئناف».');
  if (p.jobs > 0) return t('الورقة لسه مستنية في ويندوز ومش واصلة للطابعة.');
  return t('ويندوز بيقول الطابعة فيها مشكلة.');
});
async function retryTest() { await printTest(); if (!sendErr.value) step.value = trail.pop() || 'test'; }

/* ---------------------------------------------------------------- how it looks, and the fix for each wrong look */
const LOOKS = [
  { key: 'ok', icon: 'check', label: t('واضحة وكاملة'), hint: t('الكلام واضح والإطار ظاهر من الطرفين') },
  { key: 'cut', icon: 'ruler', label: t('مقطوعة من الجنب'), hint: t('حتة من الكلام أو من الإطار مش ظاهرة') },
  { key: 'junk', icon: 'alert', label: t('حروف وعلامات غريبة'), hint: t('مطبوع كلام مش مفهوم بدل الورقة') },
  { key: 'faint', icon: 'sun', label: t('باهتة'), hint: t('الكلام فاتح ومش واضح') },
  { key: 'blank', icon: 'file', label: t('طالعة فاضية'), hint: t('ورقة بيضا من غير ولا حاجة') },
] as const;
const fixNote = ref<{ tone: 'info' | 'warning'; text: string } | null>(null);
async function look(k: typeof LOOKS[number]['key']) {
  fixNote.value = null;
  if (k === 'ok') { go(d.via === 'driver' ? 'drawer' : 'cut'); return; }
  let again = true;
  if (d.via === 'driver') return lookDriver(k);
  if (k === 'cut') {
    if (!d.narrow) { d.narrow = true; fixNote.value = { tone: 'info', text: t('صغّرنا عرض الطباعة شوية. بص على الورقة الجديدة.') }; }
    else if (d.width === 80) { d.width = 58; d.narrow = false; fixNote.value = { tone: 'info', text: t('جرّبنا مقاس ٥٨ مم. لو الورقة دي كاملة يبقى الطابعة دي عرضها ٥٨.') }; }
    else { again = false; fixNote.value = { tone: 'warning', text: t('لسه مقطوعة؟ اتأكد إن الرول متركّب في النص، وإن مقاسه زي اللي اخترته.') }; }
  } else if (k === 'junk') {
    if (d.raster === 'block') { d.raster = 'columns'; fixNote.value = { tone: 'info', text: t('غيّرنا طريقة الطباعة لطريقة الطابعات القديمة. بص على الورقة الجديدة.') }; }
    else { d.via = 'driver'; fixNote.value = { tone: 'info', text: t('الطابعة دي مش فاهمة الطباعة المباشرة، فهنطبع عن طريق درايفر ويندوز. بص على الورقة الجديدة.') }; }
  } else if (k === 'faint') {
    if (!d.dark) { d.dark = true; fixNote.value = { tone: 'info', text: t('غمّقنا الطباعة. بص على الورقة الجديدة.') }; }
    else { again = false; fixNote.value = { tone: 'warning', text: t('لسه باهتة؟ الورق ممكن يكون قديم أو رخيص. جرّب رول جديد.') }; }
  } else if (k === 'blank') {
    again = false;
    fixNote.value = { tone: 'warning', text: t('غالبًا الرول متركّب بالمقلوب: الورق الحراري بيطبع من وش واحد بس. اقلب الرول (اخربش بضفرك على الورقة: الوش اللي بيسوّد هو اللي يطلع لفوق) ودوس «اطبع تاني».') };
    sent.value = false; trail.push('look'); step.value = 'test'; return;
  }
  if (again) await printTest();
}
/** Through the driver the paper, the darkness and the cut are the driver's own settings: say where, and only change the paper. */
async function lookDriver(k: typeof LOOKS[number]['key']) {
  if (k === 'ok') { go(d.via === 'driver' ? 'drawer' : 'cut'); return; }
  if (k === 'cut') {
    if (!d.a4 && d.width === 80) { d.width = 58; fixNote.value = { tone: 'info', text: t('جرّبنا مقاس ٥٨ مم. بص على الورقة الجديدة.') }; await printTest(); return; }
    fixNote.value = { tone: 'warning', text: t('لسه مقطوعة؟ من ويندوز: الإعدادات ← الطابعات ← الطابعة دي ← تفضيلات الطباعة، واختار مقاس الورق اللي في الطابعة.') };
  } else if (k === 'faint') {
    fixNote.value = { tone: 'warning', text: t('من ويندوز: الإعدادات ← الطابعات ← الطابعة دي ← تفضيلات الطباعة، وزوّد الغمقان (Darkness / Density). ولو لسه باهتة جرّب رول جديد.') };
  } else if (k === 'junk') {
    fixNote.value = { tone: 'warning', text: t('الدرايفر المتسطّب مش مناسب للطابعة دي. سطّب الدرايفر بتاعها من الـ CD أو من موقع الشركة، وبعدين اطبع تاني.') };
  } else if (k === 'blank') {
    fixNote.value = { tone: 'warning', text: t('غالبًا الرول متركّب بالمقلوب: الورق الحراري بيطبع من وش واحد بس. اقلبه واطبع تاني.') };
    sent.value = false; trail.push('look'); step.value = 'test';
  }
}
function setCut(v: boolean) { d.cut = v; go('drawer'); }

/* ---------------------------------------------------------------- the drawer: three ways, one after the other */
const KICKS: [0 | 2 | 5, boolean][] = [[2, false], [5, false], [0, true]];
const kickTry = ref(0); const kicked = ref(false);
async function kick() {
  const [pin, long] = KICKS[kickTry.value];
  sending.value = true; sendErr.value = '';
  try { await send(concat(INIT, KICK(pin, long)), { printer: d.name }); kicked.value = true; }
  catch (e) { sendErr.value = errText(e); } finally { sending.value = false; }
}
function drawerWorks() { const [pin, long] = KICKS[kickTry.value]; d.pin = pin; d.long = long; go('finish'); }

/* ---------------------------------------------------------------- saved only now */
function finish() {
  Object.assign(devices, {
    printer: 'windows', windows: d.name, receipt_via: d.via, receipt_paper: paperKey(), width: d.width, narrow: d.narrow, raster: d.raster, dark: d.dark, cut: d.cut,
    drawer: d.drawer ? 'printer' : 'none', drawer_pin: d.pin, drawer_long: d.long, auto_print: d.auto_print, open_on_cash: d.open_on_cash,
  });
  toast.success(t('الطابعة اتظبطت. أي فاتورة جديدة هتطبع عليها على طول.'));
  emit('done'); emit('close');
}

watch(() => props.open, (v) => {
  if (!v) return;
  // starts from what this PC has, so running it again only changes what the owner changes
  Object.assign(d, {
    name: devices.printer === 'windows' ? devices.windows || '' : '', via: devices.printer === 'windows' ? devices.receipt_via : 'driver', a4: devices.printer === 'windows' && devices.receipt_via === 'driver' && devices.receipt_paper === 'a4', width: devices.width, narrow: devices.printer === 'windows' && devices.narrow,
    raster: devices.printer === 'windows' ? devices.raster : 'block', dark: devices.printer === 'windows' && devices.dark, cut: true,
    drawer: devices.drawer === 'printer', pin: devices.drawer_pin, long: devices.drawer_long, auto_print: devices.printer === 'windows' ? devices.auto_print : true, open_on_cash: devices.open_on_cash,
  });
  step.value = 'pick'; trail.length = 0; sent.value = false; sendErr.value = ''; stuck.value = null; fixNote.value = null; kickTry.value = 0; kicked.value = false;
  load();
}, { immediate: true });
onBeforeUnmount(() => { if (qTimer) clearTimeout(qTimer); });
</script>
