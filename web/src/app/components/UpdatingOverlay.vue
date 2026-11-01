<template>
  <Transition name="ui-fade">
    <div v-if="updating.on" class="upd-overlay" role="alertdialog" aria-modal="true" aria-labelledby="upd-title" aria-describedby="upd-msg">
      <div class="upd-box">
        <BrandMark :size="44" />
        <h2 id="upd-title" class="upd-title">{{ updating.to ? $t('بنحدّث البرنامج لنسخة {0}', [updating.to]) : $t('بنحدّث البرنامج') }}</h2>
        <ol class="upd-steps">
          <li v-for="(s, i) in steps" :key="s" :class="{ done: i < at, now: i === at, back: rolling && i === 3 }">
            <span class="upd-dot" aria-hidden="true"><UiIcon v-if="i < at" name="check" :size="14" /></span>
            <span>{{ s }}</span>
          </li>
        </ol>
        <p id="upd-msg" class="upd-msg" aria-live="polite">{{ stageText }}</p>
        <UiAlert v-if="updating.done && updating.ok === false" tone="warning">{{ $t('التحديث ماكملش، وبياناتك زي ما هي. هتلاقي السبب في الإعدادات، التحديثات.') }}</UiAlert>
        <p v-else class="upd-note">{{ $t('متقفلش الجهاز. البرنامج هيرجع لوحده بعد دقيقة أو اتنين.') }}</p>
        <p v-if="updating.slow" class="upd-slow">{{ $t('التحديث واخد وقت أطول من العادي. لو فضل كده ربع ساعة كمان، اعمل ريستارت للجهاز وهيكمّل لوحده.') }}</p>
      </div>
    </div>
  </Transition>
  <div v-if="updating.newer && !updating.on" class="upd-newer" role="status">
    <UiIcon name="info" :size="16" />
    <span>{{ $t('البرنامج اتحدّث لنسخة {0}. افتحها لما تخلّص البيعة اللي في إيدك.', [updating.newer]) }}</span>
    <button type="button" class="ui-btn primary upd-newer-btn" @click="reload">{{ $t('افتح النسخة الجديدة') }}</button>
  </div>
</template>
<script setup lang="ts">
import { computed } from 'vue';
import { UiAlert, UiIcon } from '../../ui';
import BrandMark from '../../shell/BrandMark.vue';
import { updating } from '../updating';
import { t } from '../../i18n';

const steps = computed(() => [t('بنتأكد من ملف التحديث'), t('بناخد نسخة من بياناتك'), t('بنركّب النسخة الجديدة'), t('بنشغّلها ونتأكد إنها شغالة')]);
const ORDER: Record<string, number> = { verify: 0, prepare: 0, backup: 1, stop: 2, swap: 2, start: 3, rollback: 3, done: 4 };
const at = computed(() => (updating.done && updating.ok ? 4 : ORDER[updating.stage] ?? 0));
const rolling = computed(() => updating.stage === 'rollback');
const STAGE_TEXT: Record<string, string> = {
  verify: 'بنتأكد من ملف التحديث', prepare: 'بنجهّز النسخة الجديدة', backup: 'بناخد نسخة احتياطية من البيانات', stop: 'بنقفل النسخة القديمة',
  swap: 'بنركّب النسخة الجديدة', start: 'بنشغّل النسخة الجديدة', rollback: 'حصلت مشكلة، بنرجّع النسخة اللي كانت شغالة', done: 'التحديث خلص',
};
const stageText = computed(() => (STAGE_TEXT[updating.stage] ? t(STAGE_TEXT[updating.stage]) : updating.message || t('ثواني ونبدأ…')));
function reload() { location.reload(); }
</script>
<style>
.upd-overlay{position:fixed;inset:0;z-index:1000;display:grid;place-items:center;padding:16px;background:color-mix(in srgb, var(--bg) 92%, transparent);backdrop-filter:blur(2px)}
.upd-box{width:min(460px,100%);display:flex;flex-direction:column;align-items:center;gap:14px;padding:28px 24px;border:1px solid var(--line);border-radius:var(--r-3);background:var(--surface);box-shadow:var(--shadow-pop);text-align:center}
.upd-title{margin:0;font-size:var(--fs-h2);line-height:var(--lh-h2)}
.upd-steps{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:10px;width:100%;text-align:start}
.upd-steps li{display:flex;align-items:center;gap:10px;color:var(--ink-3);font-size:var(--fs-sm)}
.upd-steps li.done{color:var(--ink-2)}
.upd-steps li.now{color:var(--ink);font-weight:600}
.upd-steps li.back{color:var(--warn)}
.upd-dot{width:22px;height:22px;flex:none;border-radius:50%;border:2px solid var(--line);display:grid;place-items:center}
.upd-steps li.done .upd-dot{border-color:var(--ok);color:var(--ok)}
.upd-steps li.now .upd-dot{border-color:var(--accent);border-top-color:transparent;animation:upd-spin 1s linear infinite}
.upd-steps li.back .upd-dot{border-color:var(--warn);border-top-color:transparent}
.upd-msg{margin:0;color:var(--ink-2);font-size:var(--fs-sm);min-height:1.5em}
.upd-note,.upd-slow{margin:0;font-size:var(--fs-caption);color:var(--ink-2);line-height:1.6}
.upd-slow{color:var(--warn)}
.upd-newer{position:fixed;inset-inline:16px;bottom:16px;z-index:900;display:flex;align-items:center;gap:10px;flex-wrap:wrap;max-width:640px;margin-inline:auto;padding:10px 14px;border:1px solid var(--accent);border-radius:var(--r-2);background:var(--accent-soft);color:var(--ink);font-size:var(--fs-sm);box-shadow:var(--shadow-pop)}
.upd-newer span{flex:1;min-width:200px}
.upd-newer-btn{min-height:44px}
@keyframes upd-spin{to{transform:rotate(360deg)}}
@media (prefers-reduced-motion: reduce){.upd-steps li.now .upd-dot{animation:none;border-top-color:var(--accent)}}
</style>
