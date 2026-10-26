<template>
  <div class="stack lg">
    <PageHeader :title="$t('الشغل')" :description="$t('امسح التيكت أو اضغط على القطعة، وهي بتتنقل للمرحلة اللي بعدها.')" />

    <form class="lw-scan" @submit.prevent="scan">
      <UiInput ref="scanEl" v-model="code" icon="barcode" mono dir="ltr" :placeholder="$t('امسح التيكت هنا')" :aria-label="$t('التيكت')" autocomplete="off" />
      <div class="row" style="gap:6px;flex-wrap:wrap">
        <span class="sm t-2">{{ $t('ودّيها لـ:') }}</span>
        <button v-for="o in targets" :key="o.key" type="button" class="bk-chip" :class="{ on: target === o.key }" @click="target = o.key">{{ o.label }}</button>
      </div>
    </form>
    <UiAlert v-if="last" :tone="last.ok ? 'success' : 'warning'">{{ last.text }}</UiAlert>

    <UiSkeleton v-if="!pieces" :lines="8" />
    <div v-else class="lw-board">
      <section v-for="s in COLS" :key="s" class="lw-col" :class="s">
        <header><strong>{{ STAGE()[s] }}</strong><span class="caption t-3 num">{{ byStage[s].length }}</span></header>
        <p v-if="!byStage[s].length" class="caption t-3" style="padding:10px;margin:0">{{ $t('فاضي') }}</p>
        <button v-for="p in byStage[s]" :key="p.id" type="button" class="lw-card" :disabled="s === 'ready' || !can('laundry.work')" @click="move([p.id])">
          <span class="row between" style="gap:6px"><strong class="sm">{{ p.item_name }}</strong><span class="mono ltr caption t-3">{{ p.tag }}</span></span>
          <span class="caption t-2">{{ SERVICE()[p.service] }}<template v-if="p.color"> · {{ p.color }}</template></span>
          <span v-if="p.defects?.length" class="caption t-bad">{{ p.defects.join('، ') }}</span>
          <span class="row between caption"><span class="t-3 truncate">{{ p.customer_label }}</span><UiBadge v-if="p.express" tone="danger">{{ $t('مستعجل') }}</UiBadge><span v-else :class="p.due_at && new Date(p.due_at) < now ? 't-bad' : 't-3'">{{ tm(p.due_at) }}</span></span>
        </button>
      </section>
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiAlert, UiBadge, UiInput, UiSkeleton, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { stampIn } from '../bookings';
import { SERVICE, STAGE } from '../laundry';
import '../bookings.css';

/** The work floor: four columns, a scanner that never loses focus, and a piece moves on with one beep or one tap. */
const COLS = ['received', 'washing', 'ironing', 'ready'] as const;
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
const tm = (s: any) => (s ? stampIn(s, tz.value) : '');
const pieces = ref<any[] | null>(null); const code = ref(''); const target = ref(''); const last = ref<any>(null); const now = ref(new Date());
const scanEl = ref<any>(null);
const targets = computed(() => [{ key: '', label: t('المرحلة الجاية') }, { key: 'washing', label: STAGE().washing }, { key: 'ironing', label: STAGE().ironing }, { key: 'ready', label: STAGE().ready }]);
const byStage = computed(() => Object.fromEntries(COLS.map((s) => [s, (pieces.value || []).filter((p) => p.stage === s)])) as Record<string, any[]>);
async function load() { try { pieces.value = (await api.get('/api/v1/laundry/work')).pieces; now.value = new Date(); } catch (e) { toast.error(errText(e)); } }
async function move(ids: string[], tags: string[] = []) {
  try {
    const r = await api.post('/api/v1/laundry/pieces/move', { ids, tags, stage: target.value || null });
    if (!r.moved.length) last.value = { ok: false, text: t('القطعة دي مش في الشغل أو في المرحلة دي بالفعل') };
    else last.value = { ok: true, text: r.moved.map((m: any) => `${m.tag} ${m.item} ← ${STAGE()[m.to]}`).join(' · ') + (r.ready.length ? ' — ' + t('{0} جاهزة كلها واتبعتت رسالة', [r.ready.map((x: any) => x.code).join('، ')]) : '') };
    await load();
  } catch (e) { last.value = { ok: false, text: errText(e) }; }
}
async function scan() {
  const v = code.value.trim(); code.value = '';
  if (!v) return;
  await move([], [v]);
  await nextTick(); scanEl.value?.$el?.querySelector('input')?.focus();
}
let timer: any = null;
onMounted(async () => { await load(); timer = setInterval(load, 30000); await nextTick(); scanEl.value?.$el?.querySelector('input')?.focus(); });
onUnmounted(() => clearInterval(timer));
</script>
<style>
.lw-scan{display:flex;flex-direction:column;gap:10px;max-width:640px}
.lw-board{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;align-items:start}
.lw-col{border:1px solid var(--line);border-radius:var(--r-3);background:var(--tile-2);display:flex;flex-direction:column;gap:8px;padding:8px;min-height:200px}
.lw-col header{display:flex;justify-content:space-between;align-items:center;padding:4px 6px}
.lw-col.washing header{color:#3D8BFF} .lw-col.ironing header{color:var(--warn)} .lw-col.ready header{color:var(--ok)}
.lw-card{display:flex;flex-direction:column;gap:3px;padding:10px;border-radius:var(--r-2);border:1px solid var(--line);background:var(--tile);color:var(--ink);text-align:start;cursor:pointer}
.lw-card:hover:not(:disabled){border-color:var(--brand)}
.lw-card:disabled{cursor:default}
@media (max-width:900px){.lw-board{grid-template-columns:repeat(2,minmax(0,1fr))}}
</style>
