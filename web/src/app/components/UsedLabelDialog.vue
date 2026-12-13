<template>
  <UiModal :open="!!devices" :title="$t('طباعة ملصقات الأجهزة')" size="lg" @close="$emit('close')">
    <div class="ul">
      <div class="ul-set stack">
        <div class="form-grid">
          <UiField :label="$t('مقاس الملصق')" v-slot="x"><UiSelect :id="x.id" v-model="o.size" :options="sizeOptions" /></UiField>
          <UiField :label="$t('دقة الطابعة')" :hint="$t('أغلب طابعات الملصقات 203')" v-slot="x"><UiSelect :id="x.id" v-model.number="o.dpi" :options="[{ value: 203, label: '203 dpi' }, { value: 300, label: '300 dpi' }]" /></UiField>
          <template v-if="o.size === 'custom'">
            <UiField :label="$t('العرض (مم)')" v-slot="x"><UiInput :id="x.id" v-model.number="o.w" type="number" min="25" max="100" inputmode="decimal" /></UiField>
            <UiField :label="$t('الطول (مم)')" v-slot="x"><UiInput :id="x.id" v-model.number="o.h" type="number" min="15" max="80" inputmode="decimal" /></UiField>
          </template>
          <UiField :label="$t('الباركود يقرا')" :hint="o.barcode === 'imei' ? $t('أي برنامج أو محل تاني يقدر يقراه') : $t('أقصر، ويتقري هنا في البرنامج')" v-slot="x"><UiSelect :id="x.id" v-model="o.barcode" :options="[{ value: 'code', label: $t('كود الجهاز') }, { value: 'imei', label: $t('الـ IMEI أو السيريال') }]" /></UiField>
          <UiField :label="$t('نص تحت الباركود')" :hint="$t('اختياري: ضمان، رقم المحل …')" v-slot="x"><UiInput :id="x.id" v-model="o.under" maxlength="40" /></UiField>
        </div>
        <div class="ul-switches">
          <UiSwitch v-model="o.name" :label="$t('اسم الجهاز')" />
          <UiSwitch v-model="o.line" :label="$t('الـ IMEI / السيريال')" />
          <UiSwitch v-model="o.price" :label="$t('السعر')" :hint="$t('من «هيتباع بكام»')" />
          <UiSwitch v-model="o.codeText" :label="$t('الأرقام تحت الباركود')" />
          <UiSwitch v-model="o.store" :label="$t('اسم المحل')" />
        </div>
        <details class="ul-more">
          <summary>{{ $t('الطباعة مزحولة؟ حرّكها') }}</summary>
          <div class="form-grid">
            <UiField :label="$t('يمين / شمال (مم)')" :hint="$t('موجب = يمين')" v-slot="x"><UiInput :id="x.id" v-model.number="o.dx" type="number" min="-5" max="10" step="0.5" inputmode="decimal" /></UiField>
            <UiField :label="$t('فوق / تحت (مم)')" :hint="$t('موجب = لتحت')" v-slot="x"><UiInput :id="x.id" v-model.number="o.dy" type="number" min="-5" max="10" step="0.5" inputmode="decimal" /></UiField>
          </div>
        </details>
      </div>

      <div class="ul-preview">
        <span class="caption t-3">{{ $t('شكل الملصق') }}</span>
        <div class="ul-zoom" :style="{ zoom: zoom }">
          <div class="ul-face" :style="faceStyle">
            <div class="ul-in" :style="{ transform: `translate(${num(o.dx, -5, 10)}mm, ${num(o.dy, -5, 10)}mm)` }">
              <div v-if="o.store" class="ul-store">{{ storeName }}</div>
              <div v-if="o.name && first?.name" class="ul-name">{{ first.name }}</div>
              <div v-if="o.line && first?.line" class="ul-line">{{ first.line }}</div>
              <div v-if="o.price && first?.price != null" class="ul-price">{{ fmtNum(first.price, 2) }}</div>
              <div class="ul-code" v-html="previewSvg"></div>
              <div v-if="o.under" class="ul-under">{{ o.under }}</div>
            </div>
          </div>
        </div>
        <p v-if="tooWide" class="caption ug-warn">{{ $t('الباركود ده أعرض من الملصق. كبّر العرض أو خلّي الباركود يقرا كود الجهاز.') }}</p>
      </div>
    </div>

    <div class="ul-rows">
      <table class="ul-table">
        <thead><tr><th>{{ $t('الاسم على الملصق') }}</th><th>{{ $t('الـ IMEI / السيريال على الملصق') }}</th><th class="ul-qty">{{ $t('نسخ') }}</th></tr></thead>
        <tbody>
          <tr v-for="r in rows" :key="r.id">
            <td><UiInput v-model="r.name" :aria-label="$t('الاسم على ملصق {0}', [r.code])" maxlength="40" /></td>
            <td><UiInput v-model="r.line" mono :aria-label="$t('الرقم على ملصق {0}', [r.code])" maxlength="40" /></td>
            <td class="ul-qty"><UiInput v-model.number="r.qty" type="number" min="1" max="20" inputmode="numeric" :aria-label="$t('عدد نسخ {0}', [r.code])" /></td>
          </tr>
        </tbody>
      </table>
    </div>
    <template #footer>
      <UiButton variant="primary" icon="printer" @click="go">{{ $t('اطبع {0} ملصق', [count]) }}</UiButton>
      <UiButton variant="ghost" @click="reset">{{ $t('رجّع الإعدادات الأصلية') }}</UiButton>
      <UiButton variant="ghost" @click="$emit('close')">{{ $t('إلغاء') }}</UiButton>
    </template>
  </UiModal>
</template>
<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { UiButton, UiField, UiInput, UiModal, UiSelect, UiSwitch, fmtNum } from '../../ui';
import { me } from '../session';
import { t } from '../../i18n';
import { fitBarcode, toSvgMm } from '../../lib/barcode';
import { USED_LABEL_DEFAULT, type UsedLabelOpts, labelBarcode, labelRoom, loadUsedLabelOpts, printUsedLabels, saveUsedLabelOpts, deviceName } from '../used';

/**
 * Before used-device labels print: the size, what each label shows (name, IMEI/serial, price, the numbers under the bars, the shop),
 * what the barcode reads, and a nudge for a printer that prints off-centre. The name and number on each label can be changed here
 * (only on the label; the device keeps its own). The choices stay on this PC for next time.
 */
const props = defineProps<{ devices: any[] | null }>();
const emit = defineEmits<{ (e: 'close'): void }>();
const o = reactive<UsedLabelOpts>(loadUsedLabelOpts());
const rows = ref<any[]>([]);
const storeName = computed(() => me.value?.tenant.name || '');
const sizeOptions = [
  { value: 'serial', label: t('50 × 25 مم (ملصق سيريال)') },
  { value: 'shelf', label: t('60 × 40 مم') },
  { value: 'custom', label: t('مقاس تاني: اكتبه') },
];
const num = (v: any, lo: number, hi: number) => Math.min(hi, Math.max(lo, Number(v) || 0));
watch(() => props.devices, (list) => {
  rows.value = (list || []).map((d) => ({ id: d.id, code: d.code, imei: d.imei1 || d.serial || '', name: [deviceName(d), d.details].filter(Boolean).join(' '), line: d.imei1 || d.serial || '', price: d.asking ?? null, qty: 1 }));
}, { immediate: true });
watch(o, () => saveUsedLabelOpts(o), { deep: true });
const first = computed(() => rows.value[0]);
const room = computed(() => labelRoom(o));
/** The preview is drawn in real millimetres, then scaled to fit its column (about 250 px), whatever size was typed. */
const zoom = computed(() => Math.round(Math.min(1.8, 250 / ((room.value.labelW + 6) * 96 / 25.4)) * 100) / 100);
const faceStyle = computed(() => ({ width: `${room.value.labelW}mm`, height: `${room.value.labelH}mm` }));
const previewCode = computed(() => (first.value ? labelBarcode(first.value, o) : ''));
const fit = computed(() => { try { return previewCode.value ? fitBarcode(previewCode.value, room.value.w, o.dpi) : null; } catch { return null; } });
const tooWide = computed(() => fit.value?.ok === false);
const previewSvg = computed(() => (fit.value ? toSvgMm(previewCode.value, { moduleMm: fit.value.moduleMm, heightMm: room.value.h, text: o.codeText }) : ''));
const count = computed(() => rows.value.reduce((s, r) => s + Math.min(20, Math.max(1, Number(r.qty) || 1)), 0));
function reset() { Object.assign(o, USED_LABEL_DEFAULT); }
function go() { printUsedLabels(rows.value, o); emit('close'); }
</script>
<style>
.ul{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:16px;align-items:start}
.ul-switches{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:10px 16px}
.ul-more summary{cursor:pointer;font-size:var(--fs-sm);color:var(--ink-2);min-height:32px;display:flex;align-items:center}
.ul-more .form-grid{margin-top:8px}
.ul-preview{display:flex;flex-direction:column;gap:6px;align-items:center;width:260px}
.ul-zoom{background:var(--tile-2);padding:3mm;border-radius:2mm}
.ul-face{box-sizing:border-box;background:#fff;color:#000;border:1px dashed #999;overflow:hidden;padding:1mm;display:flex;align-items:center;justify-content:center}
.ul-in{display:flex;flex-direction:column;align-items:center;text-align:center;width:100%}
.ul-store{font-size:6pt;color:#333}
.ul-name{font-size:7.5pt;font-weight:700;line-height:1.2;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%}
.ul-line{font-family:monospace;font-size:7pt;direction:ltr;line-height:1.2}
.ul-price{font-size:10pt;font-weight:800;direction:ltr}
.ul-code svg{display:block;margin:.5mm auto 0}
.ul-under{font-size:6.5pt;line-height:1.2}
.ul-rows{margin-top:16px;max-height:40vh;overflow:auto}
.ul-table{width:100%;border-collapse:collapse}
.ul-table th{font-size:var(--fs-caption);color:var(--ink-3);font-weight:500;text-align:start;padding:6px 4px;border-bottom:1px solid var(--line)}
.ul-table td{padding:4px}
.ul-rows .ul-qty{width:90px}
@media (max-width:720px){.ul{grid-template-columns:1fr}.ul-preview{width:auto}}
</style>
