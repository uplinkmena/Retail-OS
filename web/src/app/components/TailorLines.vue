<template>
  <div class="stack">
    <div class="tl-add" role="group" :aria-label="$t('ضيف قطعة')">
      <span class="caption t-3">{{ $t('ضيف قطعة:') }}</span>
      <button v-for="it in items" :key="it.id" type="button" class="bk-chip" @click="add(it)"><UiIcon name="plus" :size="12" />{{ short(it.name) }}</button>
    </div>
    <UiEmpty v-if="!lines.length" icon="scissors" :title="$t('لسه مفيش قطع')" :text="$t('دوس على نوع القطعة فوق — بدلة، قميص، جلابية… — وخد المقاس.')" />

    <article v-for="(l, i) in lines" :key="l.k" class="tl-piece">
      <header class="tl-head">
        <strong>{{ itemOf(l)?.name || l.name }}</strong>
        <label class="tl-qty"><span class="caption t-3">{{ $t('العدد') }}</span><input v-model="l.qty" type="number" inputmode="numeric" min="1" dir="ltr" :aria-label="$t('عدد {0}', [itemOf(l)?.name || i + 1])" /></label>
        <span class="grow"></span>
        <strong class="num">{{ preview[i] ? fmtMoney(preview[i].total, cur) : '—' }}</strong>
        <button type="button" class="vv-x" :aria-label="$t('شيل القطعة {0}', [i + 1])" @click="lines.splice(i, 1)"><UiIcon name="trash" :size="14" /></button>
      </header>

      <template v-if="needs(l).length">
        <!-- whose sizes -->
        <div class="tl-who">
          <UiField :label="$t('المقاس لمين؟')" v-slot="x">
            <UiSelect :id="x.id" :model-value="l.spec.profile_id || (l.spec.person ? '__new' : '')" :options="personOptions" @update:model-value="(v: any) => pickPerson(l, v)" />
          </UiField>
          <template v-if="!l.spec.profile_id && (l.spec.person || l._new)">
            <UiField :label="$t('اسم صاحب المقاس')" v-slot="x"><UiInput :id="x.id" v-model="l.spec.person" :placeholder="$t('أحمد، ابنه يوسف…')" /></UiField>
            <div class="vci-chips" role="radiogroup" :aria-label="$t('النوع')" style="align-self:flex-end;padding-bottom:4px">
              <button v-for="(g, k) in GENDER()" :key="k" type="button" role="radio" class="bk-chip" :class="{ on: l.spec.gender === k }" :aria-checked="l.spec.gender === k" @click="l.spec.gender = k">{{ g }}</button>
            </div>
          </template>
        </div>
        <p v-if="last(l)" class="caption t-3 tl-last">{{ $t('آخر مقاس: {0}', [stampIn(last(l).at, tz)]) }}<template v-if="Object.keys(profileDiff(l)).length"> · {{ $t('اتغيّر عن اللي قبله: {0}', [diffText(profileDiff(l))]) }}</template></p>
        <p v-else-if="!l.spec.profile_id" class="caption t-3 tl-last">{{ customerId ? $t('مفيش مقاسات متسجلة لصاحب المقاس ده — خد مقاسه دلوقتي وهيتحفظ.') : $t('اختار العميل أو اكتب موبايله عشان المقاس يتحفظ في ملفه.') }}</p>

        <!-- the card and the numbers -->
        <div class="tl-grid">
          <MeasureCard :keys="needs(l)" :values="l.spec.measures" :diff="deltas(l)" :active="l._active" editable @pick="focus(l, $event)" />
          <div class="tl-sizes">
            <label v-for="m in labelled(l)" :key="m.key" class="tl-size" :class="{ on: l._active === m.key }">
              <span class="tl-n">{{ m.n }}</span><span class="tl-l">{{ m.ar }}</span>
              <input :ref="(el) => reg(l, m.key, el)" v-model="l.spec.measures[m.key]" type="number" inputmode="decimal" min="5" max="300" step="0.5" dir="ltr" :aria-label="`${m.ar} ${$t('بالسنتي')}`" @focus="l._active = m.key" @blur="l._active === m.key && (l._active = null)" />
            </label>
          </div>
        </div>
      </template>

      <!-- the fabric -->
      <div class="tl-fab">
        <div class="vci-chips" role="radiogroup" :aria-label="$t('القماش')">
          <button type="button" role="radio" class="bk-chip" :class="{ on: l.spec.fabric.source === 'own' }" :aria-checked="l.spec.fabric.source === 'own'" @click="l.spec.fabric.source = 'own'">{{ $t('القماش من العميل') }}</button>
          <button type="button" role="radio" class="bk-chip" :class="{ on: l.spec.fabric.source === 'shop' }" :aria-checked="l.spec.fabric.source === 'shop'" @click="l.spec.fabric.source = 'shop'">{{ $t('القماش من المحل') }}</button>
        </div>
        <div class="tl-fab-row">
          <UiField :label="l.spec.fabric.source === 'shop' ? $t('نوع القماش') : $t('وصف قماش العميل')" v-slot="x"><UiInput :id="x.id" v-model="l.spec.fabric.name" :placeholder="l.spec.fabric.source === 'shop' ? $t('صوف إيطالي رمادي') : $t('كحلي مقلّم — جابه معاه')" /></UiField>
          <label class="tl-num"><span>{{ $t('الأمتار') }}</span><input v-model="l.spec.fabric.metres" type="number" inputmode="decimal" min="0" step="0.1" dir="ltr" :aria-label="$t('عدد الأمتار')" /></label>
          <label v-if="l.spec.fabric.source === 'shop'" class="tl-num"><span>{{ $t('سعر المتر') }}</span><input v-model="l.spec.fabric.price_per_m" type="number" inputmode="decimal" min="0" dir="ltr" :aria-label="$t('سعر المتر')" /></label>
          <span v-if="l.spec.fabric.source === 'shop' && fabricCost(l)" class="tl-fc num">= {{ fmtMoney(fabricCost(l), cur) }}</span>
        </div>
      </div>

      <div v-if="optionsOf(l).length" class="form-grid">
        <UiField v-for="g in optionsOf(l)" :key="g.key" :label="g.label" v-slot="x">
          <UiSelect :id="x.id" :model-value="l.options[g.key] || ''" :options="[{ value: '', label: '—' }, ...g.choices.map((c: any) => ({ value: c.label, label: choiceLabel(c) }))]" @update:model-value="(v: any) => (l.options = { ...l.options, [g.key]: v })" />
        </UiField>
      </div>
      <UiField :label="$t('الموديل والملاحظات')" v-slot="x"><UiInput :id="x.id" v-model="l.notes" :placeholder="$t('ياقة ماو، جيوب مائلة، فتحة خلفية')" /></UiField>
      <UiSwitch v-if="needs(l).length && customerId" v-model="l.spec.save" :label="$t('احفظ المقاس في ملف العميل')" />
    </article>
  </div>
</template>
<script setup lang="ts">
import { computed, watch } from 'vue';
import { UiEmpty, UiField, UiIcon, UiInput, UiSelect, UiSwitch, fmtMoney, fmtNum } from '../../ui';
import { me } from '../session';
import { t } from '../../i18n';
import { stampIn } from '../bookings';
import { GENDER, MEASURES } from '../jobs';
import MeasureCard from './MeasureCard.vue';
import '../bookings.css';

/**
 * The tailor's pieces: tap a garment to add it, pick whose sizes, and the card fills from their file; type what you
 * measured and the card draws it, with what changed since last time marked. The fabric is the customer's own (written
 * down so it does not get lost) or the shop's (by the metre, priced into the piece).
 */
const lines = defineModel<any[]>({ required: true });
const p = defineProps<{ items: any[]; profiles: any[]; preview: any[]; customerId: string; customerName: string }>();
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
let k = 1000;
const itemOf = (l: any) => p.items.find((x) => x.id === l.item_type_id) || null;
const needs = (l: any): string[] => itemOf(l)?.meta?.measures || [];
const labelled = (l: any) => MEASURES().map((m, i) => ({ ...m, n: i + 1 })).filter((m) => needs(l).includes(m.key));
const optionsOf = (l: any) => itemOf(l)?.options || [];
const choiceLabel = (c: any) => (c.pct || c.add ? `${c.label} (${[c.pct ? `+${c.pct}%` : '', c.add ? `+${fmtNum(c.add)}` : ''].filter(Boolean).join(' ')})` : c.label);
const short = (n: string) => n.replace(/\s*\(.*\)\s*$/, '');
const fabricCost = (l: any) => Math.round((Number(l.spec.fabric.metres) || 0) * (Number(l.spec.fabric.price_per_m) || 0) * 100) / 100;

/* ---- whose sizes */
const personOptions = computed(() => [{ value: '', label: t('اختار…') }, ...p.profiles.map((x) => ({ value: x.id, label: x.person })), { value: '__new', label: t('+ شخص جديد') }]);
const profileOf = (l: any) => p.profiles.find((x) => x.id === l.spec.profile_id) || null;
const last = (l: any) => profileOf(l)?.latest || null;
const profileDiff = (l: any) => profileOf(l)?.diff || {};
const diffText = (d: Record<string, number>) => MEASURES().filter((m) => d[m.key]).map((m) => `${m.ar} ${d[m.key] > 0 ? '+' : ''}${d[m.key]}`).join('، ');
/** What this piece's numbers say against the person's newest set: only where both exist and differ. */
function deltas(l: any): Record<string, number> {
  const base = last(l)?.sizes; const out: Record<string, number> = {};
  if (!base) return out;
  for (const m of needs(l)) { const now = Number(l.spec.measures[m]); if (now > 0 && base[m] != null && Math.abs(now - base[m]) >= 0.1) out[m] = Math.round((now - base[m]) * 10) / 10; }
  return out;
}
function pickPerson(l: any, v: string) {
  if (v === '__new') { l.spec.profile_id = ''; l._new = true; l.spec.person = l.spec.person || ''; l.spec.measures = {}; return; }
  if (!v) { l.spec.profile_id = ''; l.spec.person = ''; l._new = false; return; }
  const pr = p.profiles.find((x) => x.id === v); if (!pr) return;
  l._new = false; l.spec.profile_id = pr.id; l.spec.person = pr.person; l.spec.gender = pr.gender;
  const sizes = pr.latest?.sizes || {};
  l.spec.measures = Object.fromEntries(needs(l).filter((m) => sizes[m] != null).map((m) => [m, sizes[m]]));
}
/** A customer with one person on file is that person; with none, the piece is for the customer themself. */
function assign(l: any) {
  if (l.spec.profile_id || l.spec.person || l._new || !needs(l).length) return;
  if (p.profiles.length === 1) pickPerson(l, p.profiles[0].id);
  else if (!p.profiles.length && p.customerName) { l.spec.person = p.customerName; l._new = true; }
}
watch(() => [p.profiles, p.customerName], () => lines.value.forEach(assign), { deep: true });

function add(it: any) {
  const l: any = { k: k++, item_type_id: it.id, name: '', pricing: it.pricing, width_cm: '', height_cm: '', qty: 1, unit_price: '', options: Object.fromEntries((it.options || []).filter((g: any) => g.choices?.length).map((g: any) => [g.key, g.choices[0].label])), divisions: 1, fixed_part: false, notes: '', _active: null, _new: false,
    spec: { person: '', profile_id: '', gender: 'male', measures: {}, fabric: { source: 'own', name: '', metres: '', price_per_m: '' }, save: true } };
  lines.value.push(l); assign(l);
}

/* ---- the card and the inputs talk to each other */
const refs = new Map<string, HTMLInputElement>();
const reg = (l: any, key: string, el: any) => { if (el) refs.set(`${l.k}:${key}`, el as HTMLInputElement); };
function focus(l: any, key: string) { l._active = key; refs.get(`${l.k}:${key}`)?.focus(); }
</script>
<style>
.tl-add{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.tl-piece{display:flex;flex-direction:column;gap:14px;padding:16px;border:1px solid var(--line);border-radius:var(--r-3);background:var(--tile)}
.tl-head{display:flex;align-items:center;gap:12px}
.tl-head strong:first-child{font-size:var(--fs-h3)}
.tl-qty{display:flex;align-items:center;gap:6px}
.tl-qty input{width:60px;height:44px;border:1px solid var(--line-strong);border-radius:var(--r-1);background:var(--tile);color:var(--ink);text-align:center;font-variant-numeric:tabular-nums}
.tl-who{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr) auto;gap:12px;align-items:start}
.tl-who > :first-child{grid-column:1}
.tl-last{margin:-6px 0 0}
.tl-grid{display:grid;grid-template-columns:minmax(220px,300px) minmax(0,1fr);gap:20px;align-items:center;padding:12px;border-radius:var(--r-2);background:var(--tile-2)}
.tl-fab{display:flex;flex-direction:column;gap:10px}
.tl-fab-row{display:flex;flex-wrap:wrap;gap:12px;align-items:flex-end}
.tl-fab-row .ui-field{flex:1 1 220px}
.tl-num{display:flex;flex-direction:column;gap:4px;font-size:12px;color:var(--ink-2)}
.tl-num input{width:96px;height:44px;border:1px solid var(--line-strong);border-radius:var(--r-2);background:var(--tile);color:var(--ink);text-align:center;font-size:16px;font-weight:600;font-variant-numeric:tabular-nums}
.tl-num input:focus{border-color:var(--brand);box-shadow:0 0 0 3px var(--brand-ring);outline:none}
.tl-fc{align-self:center;font-weight:700;padding-top:18px}
@media (max-width:720px){.tl-who{grid-template-columns:1fr}.tl-grid{grid-template-columns:1fr}}
</style>
