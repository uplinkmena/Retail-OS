<template>
  <div class="stack lg">
    <PageHeader :title="$t('تقويم الوحدات')" :description="$t('كل وحدة والليالي المحجوزة فيها. الليلة الأخيرة قبل يوم الخروج، فيوم الخروج متاح لضيف جديد.')">
      <template #actions>
        <UiButton variant="outline" icon="chevron" :aria-label="$t('الأسبوعين اللي فاتوا')" @click="move(-14)" />
        <UiButton variant="outline" @click="move(0)">{{ $t('النهارده') }}</UiButton>
        <UiButton variant="outline" icon="chevron" class="sc-next" :aria-label="$t('الأسبوعين الجايين')" @click="move(14)" />
      </template>
    </PageHeader>
    <section class="panel">
      <UiSkeleton v-if="!d" :lines="6" style="padding:18px" />
      <div v-else class="sc-wrap">
        <table class="sc">
          <thead><tr><th>{{ $t('الوحدة') }}</th><th v-for="x in days" :key="x" :class="{ today: x === today }"><span>{{ dayName(x) }}</span><b>{{ Number(x.slice(8)) }}</b></th></tr></thead>
          <tbody><tr v-for="u in d.units" :key="u.id">
            <th scope="row"><strong>{{ u.code }}</strong><span class="caption t-3">{{ u.item_name }}</span></th>
            <td v-for="x in days" :key="x" :class="cellClass(u.id, x)" :title="cellTitle(u.id, x)"><span v-if="startsHere(u.id, x)" class="sc-name">{{ startsHere(u.id, x)!.customer_label }}</span></td>
          </tr></tbody>
        </table>
      </div>
    </section>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiButton, UiSkeleton, toast } from '../../ui';
import { api, errText } from '../../api';
import { me } from '../session';
import { addDays } from '../bookings';
import { dateLocale } from '../../i18n';

/** Units by night for two weeks: who has each night. */
const d = ref<any>(null); const from = ref<string | null>(null);
const today = computed(() => new Date().toLocaleDateString('en-CA', { timeZone: me.value?.tenant.timezone || 'Africa/Cairo' }));
const days = computed(() => (d.value ? Array.from({ length: d.value.days }, (_, i) => addDays(d.value.from, i)) : []));
const dayName = (x: string) => new Date(`${x}T12:00:00Z`).toLocaleDateString(dateLocale(), { weekday: 'short', timeZone: 'UTC' });
const stayOn = (unit: string, x: string) => d.value.stays.find((s: any) => s.unit_id === unit && s.s_on <= x && s.last_night >= x) || null;
const startsHere = (unit: string, x: string) => { const s = stayOn(unit, x); return s && (s.s_on === x || x === d.value.from) ? s : null; };
const cellClass = (unit: string, x: string) => { const s = stayOn(unit, x); return [s ? `on ${s.status}` : '', x === today.value ? 'today' : '']; };
const cellTitle = (unit: string, x: string) => { const s = stayOn(unit, x); return s ? `${s.code} — ${s.customer_label}` : ''; };
async function load() { try { d.value = await api.get('/api/v1/stays/calendar' + (from.value ? `?from=${from.value}` : '')); } catch (e) { toast.error(errText(e)); } }
function move(n: number) { from.value = n === 0 ? null : addDays(d.value?.from || today.value, n); d.value = null; load(); }
onMounted(load);
</script>
<style>
.sc-wrap{overflow-x:auto}
.sc{border-collapse:separate;border-spacing:0;width:100%;min-width:900px;font-size:var(--fs-sm)}
.sc th,.sc td{border-bottom:1px solid var(--line);padding:0}
.sc thead th{padding:8px 4px;text-align:center;color:var(--ink-2);font-weight:500}
.sc thead th span{display:block;font-size:var(--fs-caption)}
.sc thead th.today{color:var(--brand-text, var(--brand))}
.sc tbody th{text-align:start;padding:8px 12px;white-space:nowrap;display:flex;flex-direction:column;position:sticky;inset-inline-start:0;background:var(--tile);z-index:1}
.sc td{height:44px;min-width:56px;position:relative}
.sc td.today{background:color-mix(in srgb,var(--brand) 5%,transparent)}
.sc td.on{background:color-mix(in srgb,var(--brand) 22%,var(--tile))}
.sc td.on.reserved{background:color-mix(in srgb,var(--warn) 24%,var(--tile))}
.sc-name{position:absolute;inset-block:6px;inset-inline-start:6px;white-space:nowrap;font-size:var(--fs-caption);font-weight:600;z-index:2}
.sc-next svg{transform:scaleX(-1)}
</style>
