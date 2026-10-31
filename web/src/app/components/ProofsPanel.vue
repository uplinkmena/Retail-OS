<template>
  <section class="panel">
    <div class="panel-head">
      <h2>{{ $t('البروفات') }}</h2>
      <div v-if="open" class="row" style="gap:6px">
        <label v-if="canWork" class="ui-btn outline sm"><UiIcon :name="busy === 'up' ? 'spinner' : 'upload'" :size="14" />{{ proofs.length ? $t('نسخة جديدة') : $t('ارفع التصميم') }}<input type="file" accept="image/jpeg,image/png,image/webp" class="sr-only" @change="upload" /></label>
        <UiButton v-if="canManage && !approved" size="sm" variant="ghost" icon="check" @click="handOpen = true">{{ $t('موافقة من غير بروفة') }}</UiButton>
      </div>
    </div>
    <div class="panel-body stack">
      <p v-if="!proofs.length" class="caption t-3" style="margin:0">{{ $t('لسه مفيش بروفة. ارفع صورة التصميم وابعتها للعميل — ومافيش طباعة من غير موافقته.') }}</p>
      <article v-for="(p, i) in proofs" :key="p.id" class="pp" :class="{ old: p.status === 'replaced', cur: i === 0 }">
        <ProofSheet :src="proofImage(p.media_id, 'md')" :w="dims?.w" :h="dims?.h" :status="p.status === 'replaced' || p.status === 'draft' ? null : p.status" :version="p.version" :size="i === 0 ? 'md' : 'sm'" cap />
        <div class="pp-main">
          <div class="row" style="gap:8px"><UiBadge :tone="PROOF_TONE[p.status]" dot>{{ PROOF_STATUS()[p.status] }}</UiBadge><span class="caption t-3">{{ stampIn(p.sent_at || p.created_at, tz) }}</span></div>
          <p v-if="p.note" class="sm" style="margin:0">{{ p.note }}</p>
          <p v-if="p.decided_at" class="caption t-2" style="margin:0">{{ p.status === 'approved' ? $t('وافق') : $t('طلب تعديل') }}: <strong>{{ p.decided_by }}</strong> · {{ stampIn(p.decided_at, tz) }}<template v-if="p.decision_note"> — «{{ p.decision_note }}»</template></p>
          <div v-if="open && i === 0 && ['draft', 'sent'].includes(p.status)" class="row" style="gap:6px;flex-wrap:wrap">
            <UiButton v-if="canManage && p.media_id" size="sm" variant="primary" icon="whatsapp" :loading="busy === p.id" @click="send(p)">{{ p.status === 'sent' ? $t('ابعتها تاني') : $t('ابعتها للعميل') }}</UiButton>
            <UiButton v-if="canManage" size="sm" variant="outline" icon="check" @click="openDecide(p, 'approved')">{{ $t('سجّل إنه وافق') }}</UiButton>
            <UiButton v-if="canManage" size="sm" variant="ghost" icon="edit" @click="openDecide(p, 'changes')">{{ $t('سجّل إنه عايز تعديل') }}</UiButton>
          </div>
          <a v-if="p.media_id" :href="proofImage(p.media_id, 'md')!" target="_blank" rel="noopener" class="ui-btn ghost sm pp-open"><UiIcon name="image" :size="14" />{{ $t('افتح الصورة كاملة') }}</a>
        </div>
      </article>
    </div>

    <UiModal :open="!!dec" :title="dec?.decision === 'approved' ? $t('تسجيل موافقة العميل') : $t('تسجيل طلب تعديل')" size="sm" @close="dec = null">
      <div class="stack">
        <UiField :label="dec?.decision === 'approved' ? $t('وافق إزاي؟') : $t('عايز يتعدّل إيه؟')" :hint="dec?.decision === 'approved' ? $t('واتساب، تليفون، قدامك في المحل…') : ''" v-slot="x"><UiInput :id="x.id" v-model="note" :placeholder="dec?.decision === 'approved' ? $t('وافق على واتساب الساعة 3') : $t('الخط أكبر واللون أزرق')" /></UiField>
      </div>
      <template #footer><UiButton variant="primary" icon="check" :disabled="note.trim().length < 2" :loading="busy === 'dec'" @click="decide">{{ $t('سجّل') }}</UiButton></template>
    </UiModal>
    <UiModal :open="handOpen" :title="$t('موافقة من غير بروفة')" size="sm" @close="handOpen = false">
      <UiField :label="$t('اتوافق على الشغل إزاي؟')" :hint="$t('مثلًا: العميل جاب الملف جاهز للطباعة')" v-slot="x"><UiInput :id="x.id" v-model="note" /></UiField>
      <template #footer><UiButton variant="primary" icon="check" :disabled="note.trim().length < 2" :loading="busy === 'hand'" @click="approveByHand">{{ $t('سجّل الموافقة') }}</UiButton></template>
    </UiModal>
  </section>
</template>
<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { UiBadge, UiButton, UiField, UiIcon, UiInput, UiModal, toast } from '../../ui';
import { api, errText } from '../../api';
import { me } from '../session';
import { t } from '../../i18n';
import { stampIn } from '../bookings';
import { PROOF_STATUS, PROOF_TONE, proofImage } from '../jobs';
import ProofSheet from './ProofSheet.vue';

/** A print job's proofs: every version of the artwork with where it stands; upload one, send it to the customer, record a decision by hand. */
const p = defineProps<{ jobId: string; proofs: any[]; dims?: { w: number; h: number } | null; open: boolean; canWork: boolean; canManage: boolean }>();
const emit = defineEmits<{ (e: 'changed'): void }>();
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
const busy = ref(''); const note = ref(''); const dec = ref<any>(null); const handOpen = ref(false);
const approved = computed(() => p.proofs.find((x) => x.status !== 'replaced')?.status === 'approved');
watch([dec, handOpen], () => { note.value = ''; });
async function upload(e: Event) {
  const input = e.target as HTMLInputElement; const file = input.files?.[0]; if (!file) return;
  busy.value = 'up';
  try { await api.upload(`/api/v1/press/jobs/${p.jobId}/proofs`, file, file.name); toast.success(t('البروفة اتحفظت — ابعتها للعميل')); emit('changed'); }
  catch (err) { toast.error(errText(err)); } finally { busy.value = ''; input.value = ''; }
}
async function send(x: any) {
  busy.value = x.id;
  try { const r = await api.post(`/api/v1/press/proofs/${x.id}/send`, {}); toast[r.sent ? 'success' : 'error'](r.sent ? t('اتبعتت للعميل على واتساب') : t('اتسجلت إنها اتبعتت، بس الواتساب ماوصلش — كلّم العميل')); emit('changed'); }
  catch (err) { toast.error(errText(err)); } finally { busy.value = ''; }
}
function openDecide(x: any, decision: 'approved' | 'changes') { dec.value = { id: x.id, decision }; }
async function decide() {
  busy.value = 'dec';
  try { await api.post(`/api/v1/press/proofs/${dec.value.id}/decide`, { decision: dec.value.decision, note: note.value.trim() }); dec.value = null; toast.success(t('اتسجّل')); emit('changed'); }
  catch (err) { toast.error(errText(err)); } finally { busy.value = ''; }
}
async function approveByHand() {
  busy.value = 'hand';
  try { await api.post(`/api/v1/press/jobs/${p.jobId}/approval`, { note: note.value.trim() }); handOpen.value = false; toast.success(t('اتسجّلت الموافقة')); emit('changed'); }
  catch (err) { toast.error(errText(err)); } finally { busy.value = ''; }
}
</script>
<style>
.pp{display:grid;grid-template-columns:150px minmax(0,1fr);gap:16px;align-items:start;padding-bottom:14px;border-bottom:1px solid var(--line)}
.pp:last-child{border-bottom:0;padding-bottom:0}
.pp.cur{grid-template-columns:minmax(220px,300px) minmax(0,1fr)}
.pp.old{opacity:.6}
.pp-open{align-self:flex-start}
.pp-main{display:flex;flex-direction:column;gap:8px;min-width:0}
@media (max-width:560px){.pp{grid-template-columns:1fr}}
</style>
