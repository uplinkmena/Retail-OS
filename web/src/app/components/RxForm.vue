<template>
  <div class="rx">
    <table class="rx-t">
      <thead><tr><th></th><th>SPH</th><th>CYL</th><th>AXIS</th><th>ADD</th></tr></thead>
      <tbody>
        <tr v-for="eye in EYES" :key="eye.k">
          <th scope="row">{{ eye.label }}</th>
          <td v-for="f in FIELDS" :key="f"><input v-model="model[`${eye.k}_${f}`]" class="rx-in" :inputmode="f === 'axis' ? 'numeric' : 'decimal'" dir="ltr" :disabled="disabled" :aria-label="`${eye.label} ${f.toUpperCase()}`" :placeholder="f === 'axis' ? '0–180' : '0.00'" /></td>
        </tr>
      </tbody>
    </table>
    <label class="rx-pd"><span>{{ $t('المسافة بين العينين (PD)') }}</span><input v-model="model.pd" class="rx-in" inputmode="decimal" dir="ltr" :disabled="disabled" placeholder="63" /></label>
  </div>
</template>
<script setup lang="ts">
import { t } from '../../i18n';
/** The prescription card: the right eye (OD) and the left (OS), sphere, cylinder, axis and add, and the PD — the way it is written in Egypt. */
defineProps<{ model: Record<string, any>; disabled?: boolean }>();
const EYES = [{ k: 'od', label: t('اليمين (OD)') }, { k: 'os', label: t('الشمال (OS)') }];
const FIELDS = ['sph', 'cyl', 'axis', 'add'];
</script>
<style>
.rx{display:flex;flex-direction:column;gap:10px}
.rx-t{border-collapse:collapse;width:100%;max-width:520px}
.rx-t th,.rx-t td{padding:4px;text-align:center;font-size:var(--fs-sm)}
.rx-t thead th{color:var(--ink-2);font-family:var(--mono, monospace);font-weight:600}
.rx-t tbody th{text-align:start;white-space:nowrap;color:var(--ink-2);font-weight:600}
.rx-in{width:100%;min-width:64px;height:44px;border:1px solid var(--field-line, var(--line-strong));border-radius:var(--r-2);background:var(--tile);color:var(--ink);text-align:center;font:600 15px var(--mono, monospace);font-variant-numeric:tabular-nums}
.rx-in:focus{outline:2px solid var(--brand);outline-offset:1px}
.rx-pd{display:flex;align-items:center;gap:10px;font-size:var(--fs-sm);color:var(--ink-2)}
.rx-pd .rx-in{max-width:100px}
</style>
