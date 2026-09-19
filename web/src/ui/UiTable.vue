<template>
  <div class="ui-table-wrap" :class="{ clickable }">
    <table class="ui-table" v-if="!isMobile">
      <thead>
        <tr>
          <th v-for="c in columns" :key="c.key" :style="{ width: c.width, textAlign: c.align }" :class="{ sortable: c.sortable }" :aria-sort="sort?.key === c.key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined">
            <button v-if="c.sortable" type="button" class="ui-th-btn" @click="toggleSort(c.key)">{{ c.label }}<UiIcon v-if="sort?.key === c.key" :name="sort.dir === 'asc' ? 'arrow-up' : 'arrow-down'" :size="12" /></button>
            <template v-else>{{ c.label }}</template>
          </th>
          <th v-if="$slots.actions" class="ui-th-actions"><span class="sr-only">{{ $t('إجراءات') }}</span></th>
        </tr>
      </thead>
      <tbody v-if="loading">
        <tr v-for="i in 5" :key="i"><td :colspan="columns.length + ($slots.actions ? 1 : 0)"><UiSkeleton :lines="1" height="14px" :width="i % 2 ? '70%' : '50%'" /></td></tr>
      </tbody>
      <tbody v-else-if="!rows.length">
        <tr><td :colspan="columns.length + ($slots.actions ? 1 : 0)" class="ui-td-empty"><slot name="empty"><UiEmpty :title="emptyTitle || $t('لا توجد بيانات')" :text="emptyText" /></slot></td></tr>
      </tbody>
      <tbody v-else>
        <tr v-for="(row, ri) in rows" :key="row[rowKey]" :style="{ '--i': Math.min(ri, 12) }" :tabindex="clickable ? 0 : undefined" @click="clickable && $emit('row-click', row)" @keydown.enter="clickable && $emit('row-click', row)">
          <td v-for="c in columns" :key="c.key" :style="{ textAlign: c.align }" :class="{ mono: c.mono, num: c.num }"><slot :name="'cell-' + c.key" :row="row" :value="row[c.key]">{{ row[c.key] ?? '—' }}</slot></td>
          <td v-if="$slots.actions" class="ui-td-actions" @click.stop><slot name="actions" :row="row" /></td>
        </tr>
      </tbody>
    </table>

    <div v-else class="ui-cards">
      <template v-if="loading"><div v-for="i in 3" :key="i" class="ui-card-row"><UiSkeleton :lines="2" /></div></template>
      <div v-else-if="!rows.length" class="ui-card-row"><slot name="empty"><UiEmpty :title="emptyTitle || $t('لا توجد بيانات')" :text="emptyText" /></slot></div>
      <div v-else v-for="(row, ri) in rows" :key="row[rowKey]" class="ui-card-row" :style="{ '--i': Math.min(ri, 12) }" :tabindex="clickable ? 0 : undefined" @click="clickable && $emit('row-click', row)" @keydown.enter="clickable && $emit('row-click', row)">
        <div class="ui-card-main"><slot :name="'cell-' + columns[0].key" :row="row" :value="row[columns[0].key]">{{ row[columns[0].key] }}</slot></div>
        <dl class="ui-card-kv">
          <template v-for="c in columns.slice(1)" :key="c.key"><dt>{{ c.label }}</dt><dd :class="{ mono: c.mono, num: c.num }"><slot :name="'cell-' + c.key" :row="row" :value="row[c.key]">{{ row[c.key] ?? '—' }}</slot></dd></template>
        </dl>
        <div v-if="$slots.actions" class="ui-card-actions" @click.stop><slot name="actions" :row="row" /></div>
      </div>
    </div>
  </div>
</template>
<script setup lang="ts">
import { ref, onMounted, onUnmounted } from 'vue';
import UiIcon from './UiIcon.vue';
import UiSkeleton from './UiSkeleton.vue';
import UiEmpty from './UiEmpty.vue';
export type Column = { key: string; label: string; width?: string; align?: 'right' | 'left' | 'center'; sortable?: boolean; mono?: boolean; num?: boolean };
const props = withDefaults(defineProps<{ columns: Column[]; rows: any[]; rowKey?: string; loading?: boolean; clickable?: boolean; sort?: { key: string; dir: 'asc' | 'desc' } | null; emptyTitle?: string; emptyText?: string }>(), { rowKey: 'id' });
const emit = defineEmits(['row-click', 'update:sort']);
const isMobile = ref(false);
const mq = typeof window !== 'undefined' ? window.matchMedia('(max-width: 767px)') : null;
const onMq = () => (isMobile.value = !!mq?.matches);
onMounted(() => { onMq(); mq?.addEventListener('change', onMq); });
onUnmounted(() => mq?.removeEventListener('change', onMq));
function toggleSort(key: string) {
  const dir = props.sort?.key === key && props.sort.dir === 'desc' ? 'asc' : 'desc';
  emit('update:sort', { key, dir });
}
</script>
<style>
.ui-table-wrap{width:100%;overflow-x:auto}
.ui-table{width:100%;border-collapse:separate;border-spacing:0;font-size:var(--fs-sm);line-height:var(--lh-sm)}
.ui-table th{background:var(--tile);text-align:start;padding:10px 16px;font-size:11.5px;font-weight:500;color:var(--ink-3);letter-spacing:.02em;border-bottom:1px solid var(--line-strong);white-space:nowrap;z-index:2}
.ui-th-btn{display:inline-flex;align-items:center;gap:4px;color:inherit;font:inherit}
.ui-th-btn:hover{color:var(--ink)}
.ui-table td{padding:12px 16px;border-bottom:1px solid var(--line);vertical-align:middle;color:var(--ink)}
.ui-table td.mono,.ui-card-kv dd.mono{direction:ltr;unicode-bidi:isolate;text-align:start}
.ui-table tbody tr:last-child td{border-bottom:0}
.ui-table tbody tr{animation:k-settle .2s var(--ease) both;animation-delay:calc(var(--i,0) * 18ms)}
.ui-table-wrap.clickable tbody tr{cursor:pointer}
.ui-table-wrap.clickable tbody tr:hover td{background:var(--tile-2)}
.ui-table tbody tr:focus-visible{outline:2px solid var(--focus);outline-offset:-2px}
.ui-td-empty{padding:0!important}
.ui-td-actions,.ui-th-actions{width:1%;white-space:nowrap;text-align:end}
.ui-td-actions .row{justify-content:flex-end;flex-wrap:nowrap}
.ui-cards{display:flex;flex-direction:column}
.ui-card-row{padding:14px 16px;border-bottom:1px solid var(--line);display:flex;flex-direction:column;gap:8px}
.ui-card-row:active{background:var(--tile-2)}
.ui-card-row:last-child{border-bottom:0}
.ui-table-wrap.clickable .ui-card-row{cursor:pointer}
.ui-card-main{font-weight:500}
.ui-card-kv{display:grid;grid-template-columns:auto 1fr;gap:4px 12px;margin:0;font-size:var(--fs-caption);line-height:var(--lh-caption)}
.ui-card-kv dt{color:var(--ink-3)} .ui-card-kv dd{margin:0;min-width:0;overflow-wrap:anywhere}
.ui-card-actions{display:flex;gap:8px;flex-wrap:wrap}
</style>
