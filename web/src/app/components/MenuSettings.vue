<template>
  <div class="stack lg">
    <section class="panel">
      <div class="panel-head">
        <div class="stack" style="gap:2px">
          <h2>{{ $t('القايمة الجانبية') }}</h2>
          <span class="caption t-3">{{ $t('خبّي اللي مش بتستخدمه من القايمة الجانبية. ده بيسري على كل الموظفين، والصفحة نفسها بتفضل موجودة وتفتحها من البحث فوق (Ctrl K).') }}</span>
        </div>
        <div class="row" style="gap:8px">
          <UiButton v-if="manage && hidden.size" size="sm" variant="ghost" icon="eye" @click="hidden = new Set()">{{ $t('اظهر الكل') }}</UiButton>
          <UiButton v-if="manage" size="sm" variant="primary" icon="check" :loading="busy" :disabled="!changed" @click="save">{{ $t('احفظ') }}</UiButton>
        </div>
      </div>
      <div class="panel-body">
        <p class="caption t-2" style="margin:0 0 12px">{{ $t('{0} صفحة ظاهرة من {1}', [shownCount, total]) }}</p>
        <div class="mn-grid">
          <section v-for="g in list" :key="g.label" class="mn-group" :class="{ off: g.items.every((i) => hidden.has(i.to)) }">
            <header class="mn-head">
              <strong>{{ g.label }}</strong>
              <button v-if="manage && g.items.some((i) => !locked(i.to))" type="button" class="mn-all" @click="toggleGroup(g)">
                {{ g.items.filter((i) => !locked(i.to)).every((i) => hidden.has(i.to)) ? $t('اظهر القسم') : $t('خبّي القسم') }}
              </button>
            </header>
            <ul class="mn-items">
              <li v-for="it in g.items" :key="it.to" class="mn-item" :class="{ off: hidden.has(it.to) }">
                <UiIcon :name="it.icon" :size="18" class="mn-icon" />
                <span class="grow truncate">{{ it.label }}</span>
                <span v-if="locked(it.to)" class="caption t-3">{{ $t('دايماً ظاهر') }}</span>
                <UiSwitch v-else :model-value="!hidden.has(it.to)" :label="hidden.has(it.to) ? $t('مخفي') : $t('ظاهر')" :disabled="!manage" @update:model-value="(v: boolean) => set(it.to, v)" />
              </li>
            </ul>
          </section>
        </div>
      </div>
    </section>
  </div>
</template>
<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { UiButton, UiIcon, UiSwitch, toast } from '../../ui';
import { api, errText } from '../../api';
import { me, can, loadMe } from '../session';
import { useMenu, MENU_LOCKED } from '../../shell/menu';
import { t } from '../../i18n';

/** Settings › «القايمة الجانبية»: the owner hides what the shop never uses (a roastery without «الطلبات»), for everyone. */
const { tradeGroups } = useMenu();
const manage = computed(() => can('settings.manage'));
const saved = computed(() => new Set<string>(me.value?.tenant?.menu_hidden || []));
const hidden = ref(new Set<string>(saved.value));
watch(saved, (v) => { hidden.value = new Set(v); });
const list = computed(() => tradeGroups.value.filter((g) => g.items.length));
const locked = (to: string) => MENU_LOCKED.includes(to);
const total = computed(() => list.value.reduce((n, g) => n + g.items.length, 0));
const shownCount = computed(() => list.value.reduce((n, g) => n + g.items.filter((i) => !hidden.value.has(i.to)).length, 0));
const changed = computed(() => [...hidden.value].sort().join('|') !== [...saved.value].sort().join('|'));
function set(to: string, shown: boolean) { const s = new Set(hidden.value); if (shown) s.delete(to); else s.add(to); hidden.value = s; }
function toggleGroup(g: any) {
  const items = g.items.filter((i: any) => !locked(i.to));
  const allHidden = items.every((i: any) => hidden.value.has(i.to));
  const s = new Set(hidden.value);
  for (const i of items) { if (allHidden) s.delete(i.to); else s.add(i.to); }
  hidden.value = s;
}
const busy = ref(false);
async function save() {
  busy.value = true;
  try {
    // only the pages this menu knows: one hidden earlier that is no longer in the menu (a module turned off) is kept as it was
    const known = new Set(list.value.flatMap((g) => g.items.map((i: any) => i.to)));
    const keep = [...saved.value].filter((p) => !known.has(p));
    await api.put('/api/v1/settings/menu', { hidden: [...new Set([...keep, ...hidden.value])] });
    await loadMe();
    toast.success(t('القايمة اتحفظت'));
  } catch (e) { toast.error(errText(e)); }
  finally { busy.value = false; }
}
</script>
<style scoped>
.mn-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 14px; align-items: start; }
.mn-group { border: 1px solid var(--line); border-radius: var(--r-3); background: var(--tile); overflow: hidden; }
.mn-group.off { background: var(--tile-2); }
.mn-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 10px 14px; border-bottom: 1px solid var(--line); }
.mn-all { min-height: 36px; padding: 0 12px; border-radius: var(--r-pill); border: 1px solid var(--line); background: var(--tile); color: var(--ink-2); font: inherit; font-size: var(--fs-caption); cursor: pointer; }
.mn-all:hover { color: var(--ink); border-color: var(--line-strong, var(--line)); }
.mn-items { list-style: none; margin: 0; padding: 4px 0; }
.mn-item { display: flex; align-items: center; gap: 10px; padding: 6px 14px; min-height: 48px; }
.mn-item + .mn-item { border-top: 1px solid var(--line); }
.mn-item.off { color: var(--ink-3); }
.mn-icon { color: var(--ink-3); flex: none; }
</style>
