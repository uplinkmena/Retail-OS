<template>
  <div class="stack lg">
    <fieldset class="stack">
      <legend class="hr-legend">{{ $t('بيانات الموظف') }}</legend>
      <div class="form-grid">
        <UiField :label="$t('الاسم')" required v-slot="x"><UiInput :id="x.id" v-model="f.name" autocomplete="off" /></UiField>
        <UiField :label="$t('الموبايل')" :hint="$t('بيتبعتله عليه لينك الحضور والقسيمة')" v-slot="x"><UiInput :id="x.id" v-model="f.phone" type="tel" mono inputmode="tel" /></UiField>
        <UiField :label="$t('الوظيفة')" v-slot="x"><UiInput :id="x.id" v-model="f.job" :placeholder="$t('كاشير، فني، مندوب …')" /></UiField>
        <UiField :label="$t('الفرع')" required v-slot="x"><UiSelect :id="x.id" v-model="f.branch_id" :options="branchOptions" /></UiField>
        <UiField :label="$t('رقم البطاقة')" v-slot="x"><UiInput :id="x.id" v-model="f.national_id" mono inputmode="numeric" /></UiField>
        <UiField :label="$t('بدأ الشغل يوم')" v-slot="x"><UiInput :id="x.id" v-model="f.hired_on" type="date" /></UiField>
      </div>
    </fieldset>

    <fieldset class="stack">
      <legend class="hr-legend">{{ $t('مواعيد الشغل') }}</legend>
      <div class="form-grid">
        <UiField :label="$t('ميعاد الحضور')" required v-slot="x"><UiInput :id="x.id" v-model="f.shift_start" type="time" /></UiField>
        <UiField :label="$t('ميعاد الانصراف')" required :hint="crosses ? $t('الوردية بتخلص بعد نص الليل') : ''" v-slot="x"><UiInput :id="x.id" v-model="f.shift_end" type="time" /></UiField>
        <UiField :label="$t('دقايق السماح')" :hint="$t('سيبها فاضية عشان تاخد إعداد المحل ({0} د)', [shopGrace])" v-slot="x"><UiInput :id="x.id" v-model.number="f.grace_minutes" type="number" min="0" max="120" inputmode="numeric" /></UiField>
        <UiField :label="$t('رصيد الإجازات في السنة')" v-slot="x"><UiInput :id="x.id" v-model.number="f.annual_leave" type="number" min="0" max="60" inputmode="decimal" /></UiField>
      </div>
      <div class="stack" style="gap:6px">
        <span class="ui-field-label">{{ $t('أيام الراحة') }}</span>
        <div class="hr-days" role="group" :aria-label="$t('أيام الراحة')">
          <button v-for="(w, i) in WEEKDAYS" :key="i" type="button" class="hr-day" :class="{ on: f.days_off.includes(i) }" :aria-pressed="f.days_off.includes(i)" @click="toggleDay(i)">{{ w }}</button>
        </div>
      </div>
    </fieldset>

    <fieldset v-if="pay" class="stack">
      <legend class="hr-legend">{{ $t('المرتب') }}</legend>
      <div class="form-grid">
        <UiField :label="$t('نوع المرتب')" v-slot="x"><UiSelect :id="x.id" v-model="f.pay_type" :options="[{ value: 'monthly', label: $t('شهري') }, { value: 'daily', label: $t('باليومية') }]" /></UiField>
        <UiField :label="f.pay_type === 'daily' ? $t('اليومية') : $t('المرتب في الشهر')" v-slot="x"><UiInput :id="x.id" v-model.number="f.salary" type="number" min="0" inputmode="decimal" /></UiField>
      </div>
    </fieldset>

    <fieldset class="stack">
      <legend class="hr-legend">{{ $t('الحضور') }}</legend>
      <UiSwitch v-model="f.phone_punch" :label="$t('يقدر يسجّل من موبايله')" :hint="$t('وهو في المحل بس، لو الحضور من الموبايل مفعّل في الإعدادات')" />
      <div class="form-grid">
        <UiField :label="$t('رقمه على جهاز البصمة')" :hint="$t('لو عندك جهاز بصمة: نفس الرقم المتسجل عليه')" v-slot="x"><UiInput :id="x.id" v-model="f.zk_user" mono inputmode="numeric" /></UiField>
      </div>
      <UiField :label="$t('ملاحظة')" v-slot="x"><UiInput :id="x.id" v-model="f.note" /></UiField>
    </fieldset>
  </div>
</template>
<script setup lang="ts">
import { computed } from 'vue';
import { UiField, UiInput, UiSelect, UiSwitch } from '../../ui';
import { WEEKDAYS } from '../hr';

/** The fields of an employee, for adding one and for editing (the salary only for who may see salaries). */
const props = defineProps<{ f: any; branchOptions: { value: string; label: string }[]; pay: boolean; shopGrace: number }>();
const crosses = computed(() => props.f.shift_start && props.f.shift_end && props.f.shift_end <= props.f.shift_start);
function toggleDay(i: number) { const d = props.f.days_off as number[]; const k = d.indexOf(i); if (k >= 0) d.splice(k, 1); else if (d.length < 6) d.push(i); }
</script>
<style>
.hr-legend{font-size:var(--fs-sm);font-weight:600;color:var(--ink-2);margin-bottom:4px;padding:0}
fieldset{border:0;margin:0;padding:0;min-width:0}
</style>
