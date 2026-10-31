<template>
  <div class="stack lg">
    <PageHeader :title="words.wages" :description="$t('كل أجرة مكتوبة على {0}. علّم اللي هتدفعه ويطلع من الدرج كمصروف.', [kind === 'workshop' ? $t('شغلانتها') : kind === 'tailor' ? $t('طلبيتها') : $t('طلبها')])" />
    <UiSkeleton v-if="!d" :lines="6" />
    <UiEmpty v-else-if="!d.unpaid.length" icon="users" :title="$t('مفيش أجور مستحقة')" :text="kind === 'tailor' ? $t('لما تكتب خياط وأجرته على طلبية، بيظهر هنا لحد ما يتدفع.') : kind === 'press' ? $t('لما تكتب حد من الفريق وأجرته على طلب، بيظهر هنا لحد ما يتدفع.') : $t('لما تكتب صنايعي وأجرته على شغلانة، بيظهر هنا لحد ما يتدفع.')" />
    <div v-else class="vh-grid">
      <section class="panel">
        <div class="panel-head"><h2>{{ $t('المستحق') }}</h2><span class="caption t-3">{{ $t('{0} أجرة', [d.unpaid.length]) }}</span></div>
        <div class="panel-body flush">
          <div v-for="g in byName" :key="g.name" class="jw-group">
            <label class="jw-head"><input type="checkbox" :checked="g.ids.every((id: string) => picked.has(id))" :aria-label="$t('اختار كل أجور {0}', [g.name])" @change="toggleAll(g, ($event.target as HTMLInputElement).checked)" /><strong class="sm grow">{{ g.name }}</strong><span class="num sm">{{ fmtMoney(g.total, cur) }}</span></label>
            <label v-for="w in g.rows" :key="w.id" class="jw-row">
              <input type="checkbox" :checked="picked.has(w.id)" :aria-label="$t('أجرة {0} على {1}', [w.name, w.code])" @change="toggle(w.id, ($event.target as HTMLInputElement).checked)" />
              <RouterLink :to="`${base}/${w.job_id || ''}`" class="grow stack" style="gap:0;text-decoration:none;color:inherit" @click.stop><span class="sm">{{ w.customer_label }}<span v-if="w.title" class="t-3"> — {{ w.title }}</span></span><span class="caption t-3">{{ [w.code, w.role, dayText(dayIn(w.created_at, tz))].filter(Boolean).join(' · ') }}</span></RouterLink>
              <span class="num sm">{{ fmtMoney(w.wage, cur) }}</span>
            </label>
          </div>
        </div>
      </section>
      <aside class="stack">
        <section class="panel">
          <div class="panel-body jb-facts">
            <div><span>{{ $t('المختار') }}</span><strong>{{ fmtMoney(pickedTotal, cur) }}</strong></div>
            <div><span>{{ $t('كل المستحق') }}</span><span class="num sm">{{ fmtMoney(d.unpaid.reduce((n: number, w: any) => n + w.wage, 0), cur) }}</span></div>
          </div>
          <div class="panel-foot" style="flex-direction:column;align-items:stretch;gap:8px">
            <p class="caption t-3" style="margin:0">{{ $t('بيطلع كاش من ورديتك المفتوحة كمصروف باسم اللي اتدفعله.') }}</p>
            <UiButton v-if="can('job.money') && can('cash.move')" variant="primary" icon="wallet" block :disabled="!picked.size" :loading="busy" @click="pay">{{ $t('ادفع {0}', [fmtMoney(pickedTotal, cur)]) }}</UiButton>
          </div>
        </section>
      </aside>
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiButton, UiEmpty, UiSkeleton, confirm, fmtMoney, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { dayText } from '../bookings';
import { dayIn, useVertical } from '../jobs';
import '../day.css';
import '../jobs.css';

/** What each craftsman is owed, job by job; paid from the drawer, marked paid once. */
const { kind, base, w: words } = useVertical();
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
const d = ref<any>(null); const busy = ref(false); const picked = ref(new Set<string>());
const byName = computed(() => { const by = new Map<string, any>(); for (const w of d.value?.unpaid || []) { const g = by.get(w.name) || by.set(w.name, { name: w.name, rows: [], ids: [], total: 0 }).get(w.name); g.rows.push(w); g.ids.push(w.id); g.total += w.wage; } return [...by.values()]; });
const pickedTotal = computed(() => (d.value?.unpaid || []).filter((w: any) => picked.value.has(w.id)).reduce((n: number, w: any) => n + w.wage, 0));
function toggle(id: string, on: boolean) { const s = new Set(picked.value); if (on) s.add(id); else s.delete(id); picked.value = s; }
function toggleAll(g: any, on: boolean) { const s = new Set(picked.value); for (const id of g.ids) if (on) s.add(id); else s.delete(id); picked.value = s; }
async function load() { try { d.value = await api.get('/api/v1/jobs/wages'); picked.value = new Set(); } catch (e) { toast.error(errText(e)); d.value = { owed: [], unpaid: [] }; } }
async function pay() {
  if (!(await confirm({ title: t('تدفع {0}؟', [fmtMoney(pickedTotal.value, cur.value)]), message: t('هيطلع كاش من الدرج دلوقتي.'), confirmLabel: t('ادفع'), cancelLabel: t('لسه') }))) return;
  busy.value = true;
  try { const r = await api.post('/api/v1/jobs/wages/pay', { worker_ids: [...picked.value] }); toast.success(t('اتدفع {0} لـ{1} أجرة', [fmtMoney(r.paid, cur.value), r.count])); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
onMounted(load);
</script>
<style>
.jw-group + .jw-group{border-top:1px solid var(--line)}
.jw-head{display:flex;align-items:center;gap:10px;padding:12px 18px;background:var(--tile-2);cursor:pointer}
.jw-row{display:flex;align-items:center;gap:10px;padding:10px 18px 10px 30px;border-top:1px solid var(--line);cursor:pointer}
.jw-row:hover{background:var(--tile-2)}
</style>
