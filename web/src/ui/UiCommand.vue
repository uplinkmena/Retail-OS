<template>
  <Teleport to="body">
    <Transition name="ui-fade">
      <div v-if="open" class="ui-overlay palette" @click.self="$emit('close')">
        <div class="ui-palette" role="dialog" aria-modal="true" :aria-label="$t('البحث والأوامر')" @keydown.esc="$emit('close')" @keydown.down.prevent="move(1)" @keydown.up.prevent="move(-1)" @keydown.enter.prevent="pick(flat[active])">
          <div class="ui-palette-input"><UiIcon name="search" :size="18" /><input ref="inp" v-model="term" type="search" :placeholder="$t('ابحث أو اكتب أمراً…')" autocomplete="off" :aria-label="$t('بحث')" /><kbd>Esc</kbd></div>
          <div class="ui-palette-list" role="listbox">
            <template v-if="loading"><div class="ui-palette-hint">{{ $t('جارٍ البحث…') }}</div></template>
            <template v-else-if="!flat.length"><div class="ui-palette-hint">{{ $t('لا نتائج لـ «') }}{{ term }}»</div></template>
            <template v-for="g in groups" :key="g.label">
              <div v-if="g.items.length" class="ui-palette-group">{{ g.label }}</div>
              <button v-for="it in g.items" :key="it.id" type="button" role="option" class="ui-palette-item" :class="{ on: flat[active]?.id === it.id }" :aria-selected="flat[active]?.id === it.id" @mouseenter="active = flat.indexOf(it)" @click="pick(it)">
                <UiIcon :name="it.icon || 'chevron-left'" :size="15" /><span class="ui-palette-label truncate">{{ it.label }}</span><span v-if="it.meta" class="ui-palette-meta truncate">{{ it.meta }}</span>
              </button>
            </template>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>
<script setup lang="ts">
import { ref, watch, computed, nextTick } from 'vue';
import UiIcon from './UiIcon.vue';
export type CmdItem = { id: string; label: string; meta?: string; icon?: string; action: () => void };
export type CmdGroup = { label: string; items: CmdItem[] };
const props = defineProps<{ open: boolean; commands: CmdGroup[]; search?: (q: string) => Promise<CmdGroup[]> }>();
const emit = defineEmits(['close']);
const term = ref(''); const results = ref<CmdGroup[]>([]); const loading = ref(false); const active = ref(0); const inp = ref<HTMLInputElement | null>(null);
let t: any;
const groups = computed(() => {
  const q = term.value.trim().toLowerCase();
  const cmds = props.commands.map((g) => ({ label: g.label, items: g.items.filter((i) => !q || i.label.toLowerCase().includes(q)) }));
  return q && props.search ? [...results.value, ...cmds] : cmds;
});
const flat = computed(() => groups.value.flatMap((g) => g.items));
watch(term, (q) => {
  active.value = 0; clearTimeout(t);
  if (!q.trim() || !props.search) { results.value = []; return; }
  loading.value = true;
  t = setTimeout(async () => { try { results.value = await props.search!(q.trim()); } catch { results.value = []; } finally { loading.value = false; } }, 220);
});
watch(() => props.open, async (v) => { if (v) { term.value = ''; results.value = []; active.value = 0; await nextTick(); inp.value?.focus(); } });
function move(d: number) { if (flat.value.length) active.value = (active.value + d + flat.value.length) % flat.value.length; }
function pick(it?: CmdItem) { if (!it) return; emit('close'); it.action(); }
</script>
<style>
.ui-overlay.palette{align-items:flex-start;justify-content:center;padding:12vh 16px 16px;z-index:var(--z-palette)}
.ui-palette{width:100%;max-width:640px;background:var(--tile);border:1px solid var(--line);border-radius:var(--r-3);box-shadow:var(--shadow-pop);overflow:hidden;animation:k-settle .14s var(--ease) both}
.ui-palette-input{display:flex;align-items:center;gap:12px;padding:0 16px;height:56px;border-bottom:1px solid var(--line);color:var(--ink-2)}
.ui-palette-input input{flex:1;border:0;background:none;font-size:16px;color:var(--ink);outline:none;height:100%}
.ui-palette-input kbd{font-family:var(--mono);font-size:11px;padding:1px 6px;border:1px solid var(--line-strong);color:var(--ink-3)}
.ui-palette-list{max-height:min(60vh,440px);overflow:auto}
.ui-palette-group{padding:10px 16px 4px;font-size:11.5px;letter-spacing:.05em;color:var(--ink-3)}
.ui-palette-item{display:flex;align-items:center;gap:12px;width:100%;padding:10px 16px;font-size:var(--fs-sm);color:var(--ink);text-align:start}
.ui-palette-item.on{background:var(--brand-soft);color:var(--ink)}
.ui-palette-label{flex:1}
.ui-palette-meta{color:var(--ink-3);font-size:var(--fs-caption);max-width:45%;font-family:var(--mono);direction:ltr}
.ui-palette-hint{padding:24px;text-align:center;color:var(--ink-3);font-size:var(--fs-sm)}
</style>
