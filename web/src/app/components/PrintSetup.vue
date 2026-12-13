<template>
  <!-- Settings › الطابعة: the printers of THIS PC, fixed once, so nothing ever asks which printer again (web/src/app/printing.ts) -->
  <div class="stack lg">
    <UiAlert v-if="!program" tone="info" :title="$t('الطباعة على طول من برنامج الويندوز')">
      {{ $t('المتصفح لازم يطلّعلك شباك الطباعة كل مرة، ودي حاجة في المتصفح نفسه. على برنامج UPLINKO على الويندوز بتختار الطابعة هنا مرة واحدة، وبعد كده كل حاجة بتطبع على طول من غير ما يسألك.') }}
    </UiAlert>

    <section class="panel">
      <div class="panel-head"><h2>{{ $t('طابعة الفواتير') }}</h2><span class="caption t-3">{{ $t('على الجهاز ده بس') }}</span></div>
      <div class="panel-body stack">
        <p class="caption t-2">{{ $t('فاتورة الكاشير والبيع السريع وحساب الترابيزة وتيكت المغسلة.') }}</p>
        <div class="form-grid">
          <UiField :label="$t('الطابعة')" v-slot="x">
            <UiSelect :id="x.id" :model-value="receiptName" :options="options(receiptName)" :disabled="!program || loading" @update:model-value="setReceipt" />
          </UiField>
          <UiField v-if="receiptName" :label="$t('نوعها')" v-slot="x">
            <UiSelect :id="x.id" v-model="devices.receipt_via" :options="[{ value: 'escpos', label: $t('طابعة إيصالات حرارية') }, { value: 'driver', label: $t('أي طابعة تانية') }]" />
          </UiField>
          <UiField v-if="receiptName && devices.receipt_via === 'driver'" :label="$t('مقاس الورق')" v-slot="x">
            <UiSelect :id="x.id" v-model="devices.receipt_paper" :options="[{ value: 'r80', label: $t('رول ٨٠ مم') }, { value: 'r58', label: $t('رول ٥٨ مم') }, { value: 'a4', label: 'A4' }]" />
          </UiField>
          <UiField v-else-if="receiptName" :label="$t('عرض الورق')" v-slot="x">
            <UiSelect :id="x.id" :model-value="String(devices.width)" :options="[{ value: '80', label: $t('٨٠ مم') }, { value: '58', label: $t('٥٨ مم') }]" @update:model-value="(v: string) => (devices.width = v === '58' ? 58 : 80)" />
          </UiField>
        </div>
        <p v-if="receiptName" class="caption t-3">{{ devices.receipt_via === 'driver' ? $t('بتطبع الفاتورة زي ما بتظهر على الشاشة، على أي طابعة ويندوز شايفها.') : $t('أسرع طريقة: الفاتورة بتروح نقط على طول، والطابعة بتقطع الورق وتفتح الدرج.') }}</p>
        <UiSwitch v-model="devices.auto_print" :label="$t('اطبع الفاتورة لوحدها بعد كل بيعة')" :hint="$t('البيع السريع بيطبع على طول في كل الأحوال.')" />
        <div class="row">
          <UiButton icon="printer" :loading="testing === 'receipt'" :disabled="!receiptName" @click="testReceipt">{{ $t('اطبع ورقة تجربة') }}</UiButton>
          <UiButton variant="ghost" icon="sliders" to="/devices">{{ $t('الدرج والإعدادات المتقدمة') }}</UiButton>
        </div>
      </div>
    </section>

    <section class="panel">
      <div class="panel-head"><h2>{{ $t('طابعة الورق الكبير A4') }}</h2><span class="caption t-3">{{ $t('على الجهاز ده بس') }}</span></div>
      <div class="panel-body stack">
        <p class="caption t-2">{{ $t('الفاتورة الكبيرة والعقود وعروض الأسعار والروشتات وكروت الأطفال وورق الاستيكرات A4.') }}</p>
        <div class="form-grid">
          <UiField :label="$t('الطابعة')" v-slot="x">
            <UiSelect :id="x.id" :model-value="devices.doc_printer || ''" :options="options(devices.doc_printer || '')" :disabled="!program || loading" @update:model-value="(v: string) => (devices.doc_printer = v || null)" />
          </UiField>
        </div>
        <div class="row"><UiButton icon="printer" :loading="testing === 'a4'" :disabled="!devices.doc_printer" @click="testA4">{{ $t('اطبع صفحة تجربة') }}</UiButton></div>
      </div>
    </section>
    <UiAlert v-if="error" tone="danger">{{ error }}</UiAlert>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { UiAlert, UiButton, UiField, UiSelect, UiSwitch, toast } from '../../ui';
import { errText } from '../../api';
import { t } from '../../i18n';
import { me } from '../session';
import { devices, ipc, paperPx, printCanvas, printPicture, rollMm, windowsPrinters, type WinPrinter } from '../devices';
import { PAPER, drawTestPage, printPath } from '../printing';

const program = !!ipc();
const list = ref<WinPrinter[]>([]); const loading = ref(false); const error = ref(''); const testing = ref<'' | 'receipt' | 'a4'>('');
const receiptName = computed(() => (devices.printer === 'windows' ? devices.windows || '' : ''));
/** a receipt printer by its name or driver: these take the receipt as dots; anything else prints through its own driver */
const THERMAL = /pos|receipt|thermal|80\s?mm|58\s?mm|xp-|tm-|rp-|gp-|generic\s*\/\s*text|text only|bixolon|sewoo|rongta|xprinter|star tsp|citizen ct/i;

function options(current: string) {
  const out = [{ value: '', label: t('مفيش، اسألني كل مرة') }];
  for (const p of list.value) out.push({ value: p.name, label: p.name + (p.default ? ` (${t('الأساسية في ويندوز')})` : '') + (p.offline ? ` (${t('مش متوصلة')})` : '') });
  // a printer chosen before and unplugged now stays visible, so the choice is not lost without a word
  if (current && !list.value.some((p) => p.name === current)) out.push({ value: current, label: `${current} (${t('مش موجودة دلوقتي')})` });
  return out;
}
function setReceipt(name: string) {
  if (!name) { devices.printer = 'browser'; devices.windows = null; return; }
  const p = list.value.find((x) => x.name === name);
  devices.printer = 'windows'; devices.windows = name;
  // a guess the owner can change below: a receipt printer by its name takes dots; anything else (a laser, an inkjet) gets A4
  const thermal = !!p && THERMAL.test(`${p.name} ${p.driver}`);
  devices.receipt_via = thermal ? 'escpos' : 'driver';
  if (!thermal) devices.receipt_paper = 'a4';
}
async function testReceipt() {
  testing.value = 'receipt'; error.value = '';
  try {
    if (devices.receipt_via === 'driver' && devices.receipt_paper !== 'a4') await printPicture(drawTestPage(paperPx(devices.receipt_paper === 'r58' ? 58 : 80, false), me.value?.tenant?.name || ''), { widthMm: rollMm(devices.receipt_paper), title: t('ورقة تجربة') });
    else if (devices.receipt_via === 'driver') await printPath(`/print-test?paper=a4&silent=1`, devices.windows!, PAPER.a4);
    else await printCanvas(drawTestPage(paperPx(devices.width), me.value?.tenant?.name || ''));
    toast.success(t('ورقة التجربة اتبعتت للطابعة'));
  } catch (e) { error.value = errText(e); } finally { testing.value = ''; }
}
async function testA4() {
  testing.value = 'a4'; error.value = '';
  try { await printPath('/print-test?paper=a4&silent=1', devices.doc_printer!, PAPER.a4); toast.success(t('صفحة التجربة اتبعتت للطابعة')); }
  catch (e) { error.value = errText(e); } finally { testing.value = ''; }
}
onMounted(async () => {
  if (!program) return;
  loading.value = true;
  try { list.value = await windowsPrinters(); } catch (e) { error.value = errText(e); } finally { loading.value = false; }
});
</script>
