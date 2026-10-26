import { computed, reactive, ref } from 'vue';
import { api } from '../api';
import { applyTheme } from '../theme';
import { setWords } from '../i18n';

/**
 * The customer's side of one shop, held in the browser.
 *
 * The basket lives in this device's own storage so closing the tab does not lose it, but every price on it is
 * a copy of what the server said: the total that matters is the one the server returns at checkout.
 */

export const shop = ref<any>(null);
export const shopper = ref<any>(null);
export const slug = ref('');

export type CartLine = { variant_id: string; name: string; price: number; qty: number; image_url?: string | null; unit_label?: string | null; modifiers?: { id: string; name: string; price: number }[]; key?: string };
/** A line is the variant and its choices: a large shawarma and a small one are two lines. */
export const lineKey = (variantId: string, mods?: { id: string }[]) => `${variantId}|${(mods || []).map((m) => m.id).sort().join(',')}`;
export const cart = reactive<{ lines: CartLine[] }>({ lines: [] });

const cartKey = () => `ros.shop.cart.${slug.value}`;
function saveCart() { try { localStorage.setItem(cartKey(), JSON.stringify(cart.lines)); } catch { /* private mode */ } }
function loadCart() {
  cart.lines = [];
  try { const raw = localStorage.getItem(cartKey()); if (raw) cart.lines = JSON.parse(raw); } catch { /* private mode */ }
}

export const count = computed(() => cart.lines.reduce((n, l) => n + Number(l.qty), 0));
export const goods = computed(() => cart.lines.reduce((n, l) => n + Number(l.qty) * Number(l.price), 0));

export function add(item: any, qty = 1) {
  const key = lineKey(item.variant_id, item.modifiers);
  const found = cart.lines.find((l) => (l.key || lineKey(l.variant_id, l.modifiers)) === key);
  if (found) found.qty = Number(found.qty) + qty;
  else cart.lines.push({ variant_id: item.variant_id, name: item.name, price: Number(item.price), qty, image_url: item.image_url, unit_label: item.unit_label, modifiers: item.modifiers || [], key });
  saveCart();
}
/** Takes a line key; a bare variant id still works for a line without choices. */
export function setQty(variantId: string, qty: number) {
  const i = cart.lines.findIndex((l) => (l.key || lineKey(l.variant_id, l.modifiers)) === variantId || (!l.modifiers?.length && l.variant_id === variantId));
  if (i < 0) return;
  if (qty <= 0) cart.lines.splice(i, 1);
  else cart.lines[i].qty = qty;
  saveCart();
}
export function clearCart() { cart.lines = []; saveCart(); }

/** Loads one shop by its link and paints the page in that shop's own colours. */
export async function loadShop(s: string) {
  if (shop.value && slug.value === s) return shop.value;
  slug.value = s;
  loadCart();
  shop.value = await api.get(`/api/v1/shop/${encodeURIComponent(s)}`);
  setWords(shop.value.words);
  const b = shop.value.branding || {};
  applyTheme({ look: b.look, brand: b.brand, mode: b.mode }, false);
  document.title = shop.value.name;
  return shop.value;
}

/** Answers with null rather than an error when nobody is signed in: browsing needs no account. */
export async function loadShopper() {
  try { shopper.value = (await api.get(`/api/v1/shop/${slug.value}/session`)).customer; }
  catch { shopper.value = null; }
  return shopper.value;
}
export function signedOut() { shopper.value = null; }
