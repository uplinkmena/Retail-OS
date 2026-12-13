<template>
  <div class="stack lg">
    <PageHeader :title="$t('الطابعة والقارئ والإيصال')" :description="$t('الطابعة والدرج والقارئ بيتظبطوا على كل جهاز كاشير لوحده. شكل الإيصال وإعداد الميزان واحد للمحل كله.')" />
    <UiSkeleton v-if="!s" :lines="10" />
    <div v-else class="dv-grid">
      <div class="stack lg" style="min-width:0">
        <!-- this computer -->
        <section class="panel">
          <div class="panel-head"><h2><UiIcon name="laptop" :size="18" /> {{ $t('الجهاز ده') }}</h2><span class="caption t-3">{{ $t('بيتحفظ على الجهاز ده بس') }}</span></div>
          <div class="panel-body stack">
            <div v-if="support.windows && devices.printer !== 'windows'" class="dv-wiz">
              <UiIcon name="printer" :size="26" class="t-brand" />
              <span class="grow stack" style="gap:2px"><strong>{{ $t('اطبع على طول من غير شاشة ويندوز') }}</strong><span class="caption t-3">{{ $t('المعالج بيختار الطابعة الحرارية ويجرّب الورق والقص والدرج معاك خطوة بخطوة. دقيقتين.') }}</span></span>
              <UiButton variant="primary" icon="play" @click="wizard = true">{{ $t('ابدأ المعالج') }}</UiButton>
            </div>
            <div class="dv-label">{{ $t('الطابعة متوصلة إزاي؟') }}</div>
            <div class="dv-picks" role="radiogroup" :aria-label="$t('طريقة الطباعة')">
              <button v-for="m in MODES" :key="m.value" type="button" role="radio" class="dv-pick" :class="{ on: devices.printer === m.value }" :aria-checked="devices.printer === m.value" :disabled="m.off" @click="devices.printer = m.value">
                <UiIcon :name="m.icon" :size="20" /><strong class="sm">{{ m.label }}</strong><span class="caption t-3">{{ m.hint }}</span>
              </button>
            </div>
            <UiAlert v-if="!support.usb && !support.serial && !support.windows" tone="info">{{ $t('الطباعة المباشرة والدرج محتاجين Chrome أو Edge على الكمبيوتر. من المتصفح ده هتطبع من شاشة الطباعة العادية.') }}</UiAlert>

            <div v-if="devices.printer === 'windows'" class="dv-conn">
              <UiIcon name="printer" :size="20" />
              <span class="grow stack" style="gap:2px"><strong class="sm">{{ devices.windows || $t('مفيش طابعة متختارة لسه') }}</strong>
                <UiBadge v-if="devices.windows && link !== 'unknown'" :tone="link === 'ok' ? 'success' : 'warning'" dot style="align-self:flex-start">{{ linkText }}</UiBadge></span>
              <UiButton variant="outline" icon="sliders" @click="wizard = true">{{ $t('شغّل المعالج') }}</UiButton>
            </div>
            <div v-if="devices.printer === 'windows' && devices.windows" class="form-grid">
              <UiField :label="$t('طريقة الطباعة')" :hint="viaDriver ? $t('زي صفحة التجربة بتاعة ويندوز: بتشتغل مع أي طابعة. القطع من إعدادات الدرايفر.') : $t('للطابعات الحرارية بس: أسرع، وبتقطع الورق وتفتح الدرج.')" v-slot="x">
                <UiSelect :id="x.id" v-model="devices.receipt_via" :options="[{ value: 'escpos', label: $t('مباشر (ESC/POS)') }, { value: 'driver', label: $t('عن طريق درايفر ويندوز') }]" />
              </UiField>
              <UiField v-if="viaDriver" :label="$t('الورق')" v-slot="x">
                <UiSelect :id="x.id" v-model="devices.receipt_paper" :options="[{ value: 'r80', label: $t('رول ٨٠ مم') }, { value: 'r58', label: $t('رول ٥٨ مم') }, { value: 'a4', label: $t('ورقة A4') }]" />
              </UiField>
            </div>
            <div v-if="devices.printer === 'usb'" class="dv-conn">
              <span class="grow stack" style="gap:2px"><strong class="sm">{{ devices.usb ? devices.usb.name : $t('مفيش طابعة متوصلة لسه') }}</strong>
                <UiBadge v-if="devices.usb && link !== 'unknown'" :tone="link === 'ok' ? 'success' : 'warning'" dot style="align-self:flex-start">{{ link === 'ok' ? $t('ظاهرة للمتصفح') : $t('مش ظاهرة — اتأكد من الكابل وإن الطابعة شغالة') }}</UiBadge>
                <span class="caption t-3">{{ $t('لو ويندوز مش سايبها للمتصفح، شغّل البرنامج المساعد (Zadig) مرة واحدة على الطابعة، أو استخدم منفذ COM.') }}</span></span>
              <UiButton variant="outline" icon="link" @click="pair('usb')">{{ devices.usb ? $t('غيّر الطابعة') : $t('وصّل الطابعة') }}</UiButton>
            </div>
            <div v-if="devices.printer === 'serial'" class="dv-conn">
              <UiField :label="$t('السرعة (Baud)')" v-slot="x" style="max-width:160px"><UiSelect :id="x.id" v-model="devices.baud" :options="[9600, 19200, 38400, 115200].map((b) => ({ value: b, label: String(b) }))" /></UiField>
              <span class="grow stack" style="gap:4px"><span class="caption t-3">{{ $t('أغلب الطابعات الحرارية 9600. البلوتوث بيظهر كمنفذ COM بعد ما تعمله pair من ويندوز.') }}</span>
                <UiBadge v-if="link !== 'unknown'" :tone="link === 'ok' ? 'success' : 'warning'" dot style="align-self:flex-start">{{ link === 'ok' ? $t('المنفذ ظاهر للمتصفح') : $t('مفيش منفذ متوصل — اختار المنفذ') }}</UiBadge></span>
              <UiButton variant="outline" icon="link" @click="pair('serial')">{{ $t('اختار المنفذ') }}</UiButton>
            </div>

            <div v-if="!viaDriver" class="form-grid">
              <UiField :label="$t('عرض الورق')" v-slot="x"><UiSelect :id="x.id" v-model="devices.width" :options="[{ value: 80, label: $t('رول ٨٠ مم') }, { value: 58, label: $t('رول ٥٨ مم') }]" /></UiField>
            </div>
            <UiSwitch v-model="devices.auto_print" :label="$t('اطبع الإيصال لوحده بعد كل فاتورة')" />
            <UiSwitch v-if="direct() && !viaDriver" v-model="devices.cut" :label="$t('اقطع الورق بعد الإيصال')" />
            <details v-if="direct() && !viaDriver" class="dv-more">
              <summary><UiIcon name="chevron-down" :size="16" class="dv-more-i" />{{ $t('ظبط أدق للطابعة') }}</summary>
              <div class="stack" style="margin-top:10px">
                <UiSwitch v-model="devices.narrow" :label="$t('اطبع أضيق شوية')" :hint="$t('لو الإيصال طالع مقطوع من الجنب')" />
                <UiSwitch :model-value="devices.raster === 'columns'" :label="$t('طريقة الطابعات القديمة')" :hint="$t('لو الطابعة بتطلع حروف وعلامات غريبة')" @update:model-value="(v: boolean) => (devices.raster = v ? 'columns' : 'block')" />
                <UiSwitch v-model="devices.dark" :label="$t('اطبع أغمق')" :hint="$t('لو الكلام باهت')" />
              </div>
            </details>

            <hr class="sep" />
            <div class="dv-label">{{ $t('درج الفلوس') }}</div>
            <UiSwitch :model-value="devices.drawer === 'printer'" :label="$t('الدرج متوصل بالطابعة (السلك التليفون)')" :hint="$t('الطابعة هي اللي بتفتح الدرج')" @update:model-value="(v: boolean) => (devices.drawer = v ? 'printer' : 'none')" />
            <template v-if="devices.drawer === 'printer'">
              <UiSwitch v-model="devices.open_on_cash" :label="$t('يفتح لوحده لما الدفع يكون كاش')" />
              <UiField :label="$t('منفذ الدرج في الطابعة')" :hint="$t('لو مافتحش جرّب التاني')" v-slot="x" style="max-width:260px"><UiSelect :id="x.id" v-model="devices.drawer_pin" :options="[{ value: 2, label: $t('المنفذ 2 (الأشهر)') }, { value: 5, label: $t('المنفذ 5') }, { value: 0, label: $t('الاتنين مع بعض') }]" /></UiField>
              <UiSwitch v-model="devices.drawer_long" :label="$t('دفعة أطول للدرج')" :hint="$t('لو الدرج بيتحرك ومايفتحش')" />
              <UiAlert v-if="!direct()" tone="warning">{{ support.windows ? $t('من شاشة الطباعة العادية البرنامج مايقدرش يفتح الدرج. شغّل «معالج الطابعة والدرج» فوق.') : $t('من شاشة الطباعة العادية المتصفح مايقدرش يفتح الدرج. يا إما تختار «طابعة حرارية USB» أو «منفذ COM» فوق، يا إما تفعّل «Open cash drawer» من خصائص درايفر الطابعة في ويندوز.') }}</UiAlert>
            </template>
            <div class="row" style="gap:8px">
              <UiButton icon="printer" :loading="busy === 'test'" @click="testPrint">{{ $t('اطبع إيصال تجربة') }}</UiButton>
              <UiButton v-if="devices.drawer === 'printer'" icon="wallet" :disabled="!direct()" :loading="busy === 'kick'" @click="testDrawer">{{ $t('افتح الدرج تجربة') }}</UiButton>
            </div>
          </div>
        </section>

        <!-- the barcode scanner and the scale -->
        <section class="panel">
          <div class="panel-head"><h2><UiIcon name="barcode" :size="18" /> {{ $t('قارئ الباركود والميزان') }}</h2></div>
          <div class="panel-body stack">
            <div class="dv-wiz soft">
              <UiIcon name="scale" :size="26" class="t-brand" />
              <span class="grow stack" style="gap:2px"><strong>{{ $t('جرّب القارئ وظبّط الميزان') }}</strong><span class="caption t-3">{{ $t('امسح صنف وورقة من الميزان، والمعالج بيقولك كل حاجة شغالة ولا لأ ويظبطها معاك.') }}</span></span>
              <UiButton variant="outline" icon="play" @click="scanWiz = true">{{ $t('ابدأ المعالج') }}</UiButton>
            </div>
            <UiSwitch v-model="devices.scan_auto_enter" :label="$t('كمّل المسح لوحده لو القارئ مابيبعتش Enter')" :hint="$t('على الجهاز ده بس. الحروف العربي اللي بتطلع من القارئ لما لغة الجهاز عربي بتتصلّح لوحدها دايمًا.')" />
          </div>
        </section>

        <!-- the store's receipt -->
        <section class="panel">
          <div class="panel-head"><h2><UiIcon name="receipt" :size="18" /> {{ $t('شكل الإيصال') }}</h2><span class="caption t-3">{{ $t('للمحل كله') }}</span></div>
          <fieldset class="panel-body stack dv-fs" :disabled="!can('settings.manage')">
            <div class="form-grid">
              <UiField :label="$t('الورق الأساسي')" v-slot="x"><UiSelect :id="x.id" v-model="r.paper" :options="[{ value: '80', label: $t('رول ٨٠ مم') }, { value: '58', label: $t('رول ٥٨ مم') }, { value: 'a4', label: $t('A4 (فاتورة كبيرة)') }]" /></UiField>
              <UiField :label="$t('حجم الخط')" v-slot="x"><UiSelect :id="x.id" v-model="r.font" :options="[{ value: 'normal', label: $t('عادي') }, { value: 'large', label: $t('كبير (أوضح)') }]" /></UiField>
              <UiField :label="$t('عدد النسخ')" v-slot="x"><UiSelect :id="x.id" v-model="r.copies" :options="[1, 2, 3].map((n) => ({ value: n, label: n === 1 ? $t('نسخة واحدة') : $t('{0} نسخ', [n]) }))" /></UiField>
            </div>
            <div class="dv-label">{{ $t('يظهر في الإيصال') }}</div>
            <div class="dv-toggles">
              <UiSwitch v-model="r.show_logo" :label="$t('اللوجو')" />
              <UiSwitch v-model="r.show_address" :label="$t('العنوان')" />
              <UiSwitch v-model="r.show_phone" :label="$t('التليفون')" />
              <UiSwitch v-model="r.show_tax_no" :label="$t('رقم التسجيل الضريبي')" :hint="s.tax_number ? '' : $t('اكتبه في بيانات المحل')" />
              <UiSwitch v-model="r.show_cr" :label="$t('السجل التجاري')" />
              <UiSwitch v-model="r.show_cashier" :label="$t('اسم الكاشير')" />
              <UiSwitch v-model="r.show_customer" :label="$t('اسم العميل')" />
              <UiSwitch v-model="r.show_barcode" :label="$t('باركود الفاتورة')" :hint="$t('للمرتجع بسرعة')" />
            </div>
            <UiField :label="$t('سطر فوق')" :hint="$t('تحت اسم المحل — عرض، مواعيد، فرع')" v-slot="x"><UiTextarea :id="x.id" v-model="r.header" :rows="2" :placeholder="$t('مفتوحين يوميًا من 9 الصبح لـ 12 بالليل')" /></UiField>
            <UiField :label="$t('سطر تحت')" v-slot="x"><UiTextarea :id="x.id" v-model="r.footer" :rows="2" :placeholder="$t('تابعونا على فيسبوك: ...')" /></UiField>
            <UiField :label="$t('سياسة الاستبدال والاسترجاع')" v-slot="x"><UiTextarea :id="x.id" v-model="r.policy" :rows="2" :placeholder="$t('الاستبدال خلال 14 يوم بالإيصال والمنتج بحالته')" /></UiField>
            <UiField :label="$t('كلمة الشكر')" v-slot="x"><UiInput :id="x.id" v-model="r.thanks" /></UiField>
            <div class="dv-label">{{ $t('كود QR في آخر الإيصال') }}</div>
            <div class="vci-chips" role="radiogroup" :aria-label="$t('كود QR')">
              <button v-for="q in QR" :key="q.value" type="button" role="radio" class="bk-chip" :class="{ on: r.qr === q.value }" :aria-checked="r.qr === q.value" @click="r.qr = q.value">{{ q.label }}</button>
            </div>
            <div v-if="r.qr !== 'none'" class="form-grid">
              <UiField v-if="r.qr === 'custom'" :label="$t('الرابط')" :hint="$t('صفحة فيسبوك، تقييم جوجل، واتساب…')" v-slot="x"><UiInput :id="x.id" v-model="r.qr_url" dir="ltr" placeholder="https://" /></UiField>
              <UiField :label="$t('مكتوب تحته')" v-slot="x"><UiInput :id="x.id" v-model="r.qr_label" /></UiField>
            </div>
            <div v-if="can('settings.manage')" class="row" style="gap:8px">
              <span class="grow"></span>
              <UiButton variant="primary" icon="check" :loading="busy === 'save'" :disabled="!dirty" @click="save">{{ $t('احفظ شكل الإيصال') }}</UiButton>
            </div>
          </fieldset>
        </section>
      </div>

      <!-- the preview -->
      <aside class="dv-prev">
        <div class="dv-prev-head"><strong class="sm">{{ $t('معاينة') }}</strong>
          <div class="vci-chips" role="radiogroup" :aria-label="$t('مقاس المعاينة')">
            <button v-for="w in ['80', '58', 'a4']" :key="w" type="button" role="radio" class="bk-chip" :class="{ on: prevPaper === w }" :aria-checked="prevPaper === w" @click="prevPaper = w as any">{{ w === 'a4' ? 'A4' : $t('{0} مم', [w]) }}</button>
          </div>
        </div>
        <div class="dv-paper rc-print-target"><ReceiptPaper :d="sample" :rs="r" :paper="prevPaper" /></div>
      </aside>
    </div>
    <PrinterWizard :open="wizard" @close="wizard = false" @done="checkLink" />
    <ScannerWizard :open="scanWiz" @close="scanWiz = false" />
  </div>
</template>
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiAlert, UiBadge, UiButton, UiField, UiIcon, UiInput, UiSelect, UiSkeleton, UiSwitch, UiTextarea, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { devices, direct, kickDrawer, pairSerial, pairUsb, paperPx, printCanvas, printPicture, rollMm, support, windowsPrinters, type WinPrinter } from '../devices';
import { drawReceipt, printDriverTest } from '../printing';
import ReceiptPaper from '../components/ReceiptPaper.vue';
import PrinterWizard from '../components/PrinterWizard.vue';
import ScannerWizard from '../components/ScannerWizard.vue';
import { useRoute } from 'vue-router';
import '../bookings.css';
import '../books.css';

/** This computer's printer and drawer, and the store's receipt — designed beside a live receipt. */
const s = ref<any>(null); const busy = ref('');
const r = reactive<any>({}); let saved = '';
const dirty = computed(() => JSON.stringify(r) !== saved);
// the program's own window prints to a Windows printer by name; a browser talks to the printer over USB or a COM port itself
const MODES = computed(() => (support.windows ? [
  { value: 'windows', icon: 'printer', label: t('من البرنامج على طول'), hint: t('أي طابعة متسطّبة على ويندوز، من غير شاشة الطباعة'), off: false },
  { value: 'browser', icon: 'file', label: t('من شاشة الطباعة'), hint: t('أي طابعة على ويندوز، A4 أو حرارية'), off: false },
] : [
  { value: 'browser', icon: 'printer', label: t('من شاشة الطباعة'), hint: t('أي طابعة على ويندوز — A4 أو حرارية'), off: false },
  { value: 'usb', icon: 'link', label: t('طابعة حرارية USB'), hint: t('طباعة على طول من غير أسئلة، قطع الورق، وفتح الدرج'), off: !support.usb },
  { value: 'serial', icon: 'link', label: t('منفذ COM أو بلوتوث'), hint: t('للطابعات اللي بتظهر كمنفذ COM'), off: !support.serial },
]) as any[]);
const wizard = ref(false); const scanWiz = ref(false);
const QR = [{ value: 'shop', label: t('رابط المحل (العميل يطلب من موبايله)') }, { value: 'custom', label: t('رابط تختاره') }, { value: 'none', label: t('من غير') }];
const prevPaper = ref<'58' | '80' | 'a4'>('80');

/* the sample sale the preview and the test print show */
const qr = ref<any>(null);
const sample = computed(() => {
  const st = s.value || {};
  return {
    store: { name: st.name || me.value?.tenant.name, legal_name: st.legal_name, phone: st.phone, address: st.address, tax_number: st.tax_number || '123-456-789', commercial_register: st.commercial_register || '45678',
      logo_url: st.branding?.logo_url || null, currency: st.currency || 'EGP', tax: st.settings?.tax || { inclusive: true } },
    branch: me.value?.branches?.[0] ? { name: me.value.branches[0].name, address: null, phone: null } : null,
    sale: { code: 'INV-000123', kind: 'sale', completed_at: new Date().toISOString(), sold_by_name: me.value?.user.name, customer_label: t('محمد علي'), subtotal: 485, discount_total: 15, tax_total: 0, total: 470, change_given: 30, credit_total: 0, note: null },
    lines: [{ name: t('قميص قطن أبيض — L'), qty: 1, unit_price: 250, total: 250, discount_amount: 0 }, { name: t('شراب رياضي'), qty: 3, unit_price: 45, total: 135, discount_amount: 0 }, { name: t('حزام جلد'), qty: 1, unit_price: 115, total: 100, discount_amount: 15 }],
    payments: [{ method: 'cash', amount: 500 }], promotions: [], original: null, footer: null, qr: r.qr === 'none' ? null : qr.value,
  };
});
let qt: any = null;
watch(() => [r.qr, r.qr_url], () => { clearTimeout(qt); qt = setTimeout(loadQr, 400); });
async function loadQr() {
  if (!r.qr || r.qr === 'none' || (r.qr === 'custom' && !/^https?:\/\/\S+\.\S+/.test(r.qr_url || ''))) { qr.value = null; return; }
  try { qr.value = await api.get(`/api/v1/settings/receipt/qr?kind=${r.qr}${r.qr === 'custom' ? `&url=${encodeURIComponent(r.qr_url)}` : ''}`); } catch { qr.value = null; }
}

/** Is the printer the browser was given still there? Looked at when the page opens, when it is paired and when a cable moves. */
const link = ref<'ok' | 'missing' | 'unknown'>('unknown');
const winP = ref<WinPrinter | null>(null);
const linkText = computed(() => {
  const p = winP.value;
  if (!p) return t('مش موجودة على الجهاز دلوقتي — شغّل المعالج');
  if (p.offline) return t('ويندوز شايفها مش متوصلة');
  if (p.paper) return t('الورق خلص أو اتزنق');
  if (p.paused || p.problem) return t('فيها مشكلة في ويندوز');
  return t('جاهزة');
});
async function checkLink() {
  try {
    if (devices.printer === 'windows' && support.windows) {
      winP.value = (await windowsPrinters()).find((p) => p.name === devices.windows) || null;
      link.value = winP.value && !winP.value.offline && !winP.value.paper && !winP.value.paused && !winP.value.problem ? 'ok' : 'missing';
    } else if (devices.printer === 'usb' && support.usb) { const all = await (navigator as any).usb.getDevices(); link.value = all.some((x: any) => devices.usb && x.vendorId === devices.usb.vendorId && x.productId === devices.usb.productId) ? 'ok' : 'missing'; }
    else if (devices.printer === 'serial' && support.serial) link.value = (await (navigator as any).serial.getPorts()).length ? 'ok' : 'missing';
    else link.value = 'unknown';
  } catch { link.value = 'unknown'; }
}
watch(() => devices.printer, checkLink);
async function pair(kind: 'usb' | 'serial') { try { if (kind === 'usb') await pairUsb(); else await pairSerial(); await checkLink(); toast.success(t('الطابعة اتوصلت')); } catch (e: any) { if (e?.name !== 'NotFoundError') toast.error(errText(e)); } }
/** The printer is reached through its own Windows driver (any printer), not with ESC/POS bytes (thermal printers only). */
const viaDriver = computed(() => devices.printer === 'windows' && devices.receipt_via === 'driver');
/**
 * The test goes the same way the receipts of this PC go: through the driver, or as ESC/POS. Windows taking the job is not the
 * paper, so it says «sent», and a few seconds later looks at Windows' queue: a job still waiting there never reached the printer.
 */
async function testPrint() {
  if (!direct()) { document.body.classList.add('rcp-print'); window.print(); setTimeout(() => document.body.classList.remove('rcp-print'), 500); return; }
  busy.value = 'test';
  try {
    if (viaDriver.value) {
      if (!support.windows) throw new Error(t('الطباعة عن طريق الدرايفر من برنامج UPLINKO على الويندوز بس.'));
      const p = (await windowsPrinters()).find((x) => x.name === devices.windows);
      if (!p) throw new Error(t('ويندوز مش لاقي الطابعة «{0}» دلوقتي. شغّل المعالج واختارها تاني.', [devices.windows || '']));
      if (devices.receipt_paper === 'a4') await printDriverTest({ printer: p.name, paper: 'a4', driver: p.driver, port: p.port });
      else await printPicture(await drawReceipt(sample.value, r, paperPx(devices.receipt_paper === 'r58' ? 58 : 80, false)), { printer: p.name, widthMm: rollMm(devices.receipt_paper), title: t('إيصال تجربة') });
    } else {
      await printCanvas(await drawReceipt(sample.value, r, paperPx(devices.width)), 1, false);
    }
    toast.success(t('ورقة التجربة اتبعتت للطابعة. بص عليها.'));
    if (devices.printer === 'windows') setTimeout(checkQueue, 6000);
  }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function checkQueue() {
  try {
    const p = (await windowsPrinters()).find((x) => x.name === devices.windows);
    if (!p) return;
    if (p.offline) toast.error(t('ويندوز شايف الطابعة «{0}» مش متوصلة، فالورقة ماوصلتلهاش. اتأكد من الكابل والكهربا.', [p.name]));
    else if (p.paper) toast.error(t('ويندوز بيقول ورق الطابعة خلص أو اتزنق.'));
    else if (p.jobs > 0) toast.error(t('ورقة التجربة لسه مستنية في ويندوز ومش واصلة للطابعة. لو مطلعتش، جرّب الطريقة التانية في «طريقة الطباعة».'));
    await checkLink();
  } catch { /* only a hint */ }
}
async function testDrawer() { busy.value = 'kick'; try { await kickDrawer(); } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; } }
async function save() {
  busy.value = 'save';
  const nz = (x: any) => (typeof x === 'string' ? x.trim() || null : x);
  try { s.value = await api.put('/api/v1/settings/receipt', { ...r, header: nz(r.header), footer: nz(r.footer), policy: nz(r.policy), qr_url: nz(r.qr_url), qr_label: nz(r.qr_label), thanks: (r.thanks || '').trim(), copies: Number(r.copies) });
    Object.assign(r, s.value.receipt); saved = JSON.stringify(r); toast.success(t('شكل الإيصال اتحفظ')); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
const hw: any = typeof navigator !== 'undefined' ? navigator : {};
const route = useRoute();
onMounted(async () => {
  if (route.query.wizard === '1' && support.windows) wizard.value = true;
  if (route.query.wizard === 'scanner') scanWiz.value = true;
  checkLink(); for (const k of ['usb', 'serial']) { try { hw[k]?.addEventListener('connect', checkLink); hw[k]?.addEventListener('disconnect', checkLink); } catch { /* not supported here */ } }
  try { s.value = await api.get('/api/v1/settings'); Object.assign(r, s.value.receipt); saved = JSON.stringify(r); prevPaper.value = r.paper === 'a4' ? 'a4' : (String(devices.width) as any); loadQr(); }
  catch (e) { toast.error(errText(e)); }
});
onBeforeUnmount(() => { clearTimeout(qt); for (const k of ['usb', 'serial']) { try { hw[k]?.removeEventListener('connect', checkLink); hw[k]?.removeEventListener('disconnect', checkLink); } catch { /* nothing to undo */ } } });
</script>
<style>
.dv-grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(320px,400px);gap:24px;align-items:start}
.dv-prev{position:sticky;top:calc(var(--head-h, 60px) + 16px);display:flex;flex-direction:column;gap:10px;max-height:calc(100vh - var(--head-h, 60px) - 32px)}
.dv-prev-head{display:flex;align-items:center;justify-content:space-between;gap:8px}
.dv-paper{overflow:auto;padding:4px 12px 16px;border-radius:var(--r-3);background:var(--tile-2);border:1px solid var(--line)}
.dv-paper .rc{margin:12px auto}
.dv-paper .rc.a4{width:100%;font-size:11px}
.dv-label{font-weight:600;font-size:var(--fs-sm);color:var(--ink-2)}
.dv-picks{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px}
.dv-pick{display:flex;flex-direction:column;align-items:flex-start;gap:4px;padding:14px;border:1.5px solid var(--line);border-radius:var(--r-2);background:var(--tile);text-align:start;color:var(--ink-2)}
.dv-pick:hover:not(:disabled){border-color:var(--line-strong)}
.dv-pick.on{border-color:var(--brand);background:var(--brand-soft);color:var(--ink)}
.dv-pick:disabled{opacity:.5}
.dv-conn{display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:12px 14px;border-radius:var(--r-2);background:var(--tile-2)}
.dv-wiz{display:flex;align-items:center;gap:14px;flex-wrap:wrap;padding:14px 16px;border-radius:var(--r-2);border:1.5px solid var(--brand);background:var(--brand-soft)}
.dv-wiz.soft{border-color:var(--line);background:var(--tile-2)}
.dv-more summary{cursor:pointer;font-weight:600;font-size:var(--fs-sm);color:var(--ink-2);min-height:44px;display:flex;align-items:center;gap:6px;list-style:none}
.dv-more summary::-webkit-details-marker{display:none}
.dv-more-i{transition:transform var(--t-fast) var(--ease)}
.dv-more[open] .dv-more-i{transform:rotate(180deg)}
.dv-toggles{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:10px 18px}
.dv-fs{border:0;margin:0;min-width:0}
.vci-chips{display:flex;flex-wrap:wrap;gap:8px}
.panel-head h2{display:inline-flex;align-items:center;gap:8px}
@media (max-width:1100px){.dv-grid{grid-template-columns:1fr}.dv-prev{position:static;max-height:none}}
@media print{
  body.rcp-print *{visibility:hidden}
  body.rcp-print .rc-print-target,body.rcp-print .rc-print-target *{visibility:visible}
  body.rcp-print .rc-print-target{position:absolute;inset:0 0 auto 0;background:#fff;border:0;padding:0}
  body.rcp-print .rc{box-shadow:none;margin:0 auto}
}
</style>
