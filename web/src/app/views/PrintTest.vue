<template>
  <!-- the test page Settings › الطابعة prints on a printer through its own driver: a frame from edge to edge, Arabic, both digits -->
  <div class="pt" :class="paper">
    <div class="pt-sheet">
      <p class="pt-brand ltr">UPLINKO</p>
      <h1>{{ $t('ورقة تجربة الطابعة') }}</h1>
      <p v-if="store" class="pt-store">{{ store }}</p>
      <div class="pt-frame"><strong>{{ $t('الإطار ده لازم يظهر كامل') }}</strong><span>{{ $t('من الطرفين') }}</span></div>
      <dl class="pt-lines">
        <div><dt>{{ $t('قميص قطن أبيض') }}</dt><dd class="num ltr">250.00</dd></div>
        <div><dt>{{ $t('شراب رياضي × 3') }}</dt><dd class="num ltr">135.00</dd></div>
        <div><dt>{{ $t('حزام جلد') }}</dt><dd class="num ltr">85.00</dd></div>
        <div class="pt-total"><dt>{{ $t('الإجمالي') }}</dt><dd class="num ltr">470.00</dd></div>
      </dl>
      <p class="pt-digits">١٢٣٤٥٦٧٨٩٠ · <span class="ltr">1234567890</span></p>
      <dl v-if="printer" class="pt-info">
        <div><dt>{{ $t('الطابعة') }}</dt><dd class="ltr">{{ printer }}</dd></div>
        <div v-if="driver"><dt>{{ $t('الدرايفر') }}</dt><dd class="ltr">{{ driver }}</dd></div>
        <div v-if="port"><dt>{{ $t('المنفذ') }}</dt><dd class="ltr">{{ port }}</dd></div>
        <div><dt>{{ $t('الطريقة') }}</dt><dd>{{ $t('عن طريق درايفر ويندوز') }}</dd></div>
        <div><dt>{{ $t('الورق') }}</dt><dd>{{ paper === 'a4' ? $t('ورقة A4') : paper === 'r58' ? $t('رول ٥٨ مم') : $t('رول ٨٠ مم') }}</dd></div>
      </dl>
      <p class="pt-when">{{ when }}</p>
      <p class="pt-ok">{{ $t('لو الورقة دي واضحة وكاملة، الطابعة تمام') }}</p>
    </div>
  </div>
</template>
<script setup lang="ts">
import { onMounted } from 'vue';
import { useRoute } from 'vue-router';
import { printIfCopy } from '../printing';

const route = useRoute();
const paper = (['a4', 'r80', 'r58'].includes(String(route.query.paper)) ? String(route.query.paper) : 'a4') as 'a4' | 'r80' | 'r58';
let store = ''; try { store = localStorage.getItem('ros.store') || ''; } catch { /* private mode */ }
const when = new Date().toLocaleString('ar-EG');
const q = (k: string) => String(route.query[k] || '').slice(0, 120);
const printer = q('printer'), driver = q('driver'), port = q('port');
onMounted(() => printIfCopy(paper === 'a4' ? 'a4' : 'receipt', { measure: () => (document.querySelector('.pt-sheet') as HTMLElement).scrollHeight + 24 }));
</script>
<style>
.pt{min-height:100vh;background:#fff;color:#000;display:flex;justify-content:center;align-items:flex-start;padding:12px 0;font-family:"IBM Plex Sans Arabic",Tahoma,sans-serif}
.pt-sheet{width:100%;max-width:180mm;display:flex;flex-direction:column;align-items:center;gap:10px;text-align:center}
.pt.r80 .pt-sheet{max-width:72mm}.pt.r58 .pt-sheet{max-width:50mm}
.pt-brand{font-weight:700;font-size:22px;letter-spacing:.12em}
.pt h1{font-size:20px;line-height:1.4}
.pt-store{font-size:14px}
.pt-frame{width:100%;border:3px solid #000;padding:14px 6px;display:flex;flex-direction:column;gap:2px}
.pt-lines{width:100%;margin:0;display:flex;flex-direction:column;gap:6px}
.pt-lines div{display:flex;justify-content:space-between;gap:8px}
.pt-lines dt,.pt-lines dd{margin:0}
.pt-total{border-top:2px solid #000;padding-top:6px;font-weight:700;font-size:18px}
.pt-info{width:100%;margin:0;display:flex;flex-direction:column;gap:3px;font-size:12px;border-top:1px dashed #000;padding-top:6px}
.pt-info div{display:flex;justify-content:space-between;gap:8px}.pt-info dt,.pt-info dd{margin:0}.pt-info dd{font-weight:700;overflow-wrap:anywhere;text-align:end}
.pt-digits{font-size:15px}.pt-when{font-size:12px}.pt-ok{font-weight:700}
@media print{.pt{padding:0}@page{margin:0}}
</style>
