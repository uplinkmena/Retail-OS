<template>
  <button class="side-icon-btn nb-btn" type="button" :aria-label="unread ? $t('التنبيهات ({0} جديدة)', [unread]) : $t('التنبيهات')" :title="$t('التنبيهات')" @click="openPanel">
    <UiIcon name="bell" :size="18" />
    <span v-if="unread" class="nb-dot num" aria-hidden="true">{{ unread > 9 ? '9+' : unread }}</span>
  </button>

  <UiDrawer :open="open" :title="$t('التنبيهات')" :subtitle="unread ? $t('{0} لسه ماتقرتش', [unread]) : $t('كله مقروء')" width="460px" @close="open = false">
    <UiSkeleton v-if="loading" :lines="8" />
    <UiEmpty v-else-if="!items.length" icon="bell" :title="$t('مفيش تنبيهات')" :text="$t('هنا هتلاقي النواقص والصلاحية وفروق الخزنة والرسايل اللي ماوصلتش.')" />
    <div v-else class="nb-list">
      <component
        :is="n.link ? 'router-link' : 'div'" v-for="n in items" :key="n.id" :to="n.link"
        class="nb-row" :class="[n.severity, { unread: !n.read }]" @click="n.link && (open = false)"
      >
        <span class="nb-mark" aria-hidden="true"></span>
        <span class="stack" style="gap:3px;min-width:0">
          <strong class="sm">{{ n.title }}</strong>
          <span v-if="n.body" class="caption t-2 nb-body">{{ n.body }}</span>
          <span class="caption t-3">{{ fmtRel(n.created_at) }}</span>
        </span>
      </component>
    </div>
    <template v-if="items.length" #footer>
      <UiButton :loading="busy" :disabled="!unread" @click="readAll">{{ $t('علّم الكل كمقروء') }}</UiButton>
    </template>
  </UiDrawer>
</template>
<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from 'vue';
import { UiButton, UiDrawer, UiEmpty, UiIcon, UiSkeleton, fmtRel } from '../ui';
import { api } from '../api';
import { me } from '../app/session';

/**
 * The bell: what the app has to say that is not worth a WhatsApp message — a shelf that ran short, a drawer
 * that did not balance, a receipt that never arrived. It polls quietly and fails quietly, and it never polls
 * without a session — a 401 from a background poll would throw the whole app back to the login page.
 */
const POLL_MS = 60_000;

const open = ref(false); const loading = ref(true); const busy = ref(false);
const items = ref<any[]>([]); const unread = ref(0);
let timer: any = null;

async function poll() {
  if (!me.value) { loading.value = false; return; }
  try { const r = await api.get('/api/v1/notifications?limit=30'); items.value = r.items; unread.value = r.unread; }
  catch { /* stay quiet */ } finally { loading.value = false; }
}
function openPanel() { open.value = true; poll(); }
async function readAll() {
  busy.value = true;
  try { await api.post('/api/v1/notifications/read', { all: true }); await poll(); }
  catch { /* stay quiet */ } finally { busy.value = false; }
}
watch(me, (v) => { if (v) poll(); else { items.value = []; unread.value = 0; } });
onMounted(() => { poll(); timer = setInterval(poll, POLL_MS); });
onUnmounted(() => clearInterval(timer));
</script>
<style>
.nb-btn{position:relative}
.nb-dot{position:absolute;top:2px;inset-inline-end:2px;min-width:16px;height:16px;padding:0 4px;border-radius:999px;background:var(--bad);color:#fff;font-size:10px;font-weight:700;display:grid;place-items:center;line-height:1}
.nb-list{display:flex;flex-direction:column;margin:-20px}
.nb-row{display:flex;gap:12px;padding:14px 20px;border-bottom:1px solid var(--line);color:var(--ink);text-decoration:none}
.nb-row:last-child{border-bottom:0}
.nb-row.unread{background:var(--brand-soft)}
a.nb-row:hover{background:var(--tile-2)}
.nb-mark{flex:none;width:8px;height:8px;margin-top:6px;border-radius:50%;background:var(--ink-3)}
.nb-row.warn .nb-mark{background:var(--warn)}
.nb-row.danger .nb-mark{background:var(--bad)}
.nb-row.success .nb-mark{background:var(--ok)}
.nb-body{white-space:pre-wrap;word-break:break-word}
</style>
