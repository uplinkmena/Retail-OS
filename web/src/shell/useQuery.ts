import { ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
/** Two-way bind a filter object with the URL query so views are shareable. */
export function useQueryState<T extends Record<string, any>>(defaults: T) {
  const route = useRoute(); const router = useRouter();
  const state = ref<T>({ ...defaults, ...pick(route.query) } as T);
  function pick(q: any) { const o: any = {}; for (const k of Object.keys(defaults)) if (q[k] !== undefined) o[k] = typeof defaults[k] === 'number' ? Number(q[k]) : q[k]; return o; }
  watch(state, (v) => { const q: any = {}; for (const [k, val] of Object.entries(v)) if (val !== '' && val !== null && val !== undefined && val !== defaults[k]) q[k] = String(val); router.replace({ query: q }); }, { deep: true });
  return state;
}
export function useAsync<T>(fn: () => Promise<T>) {
  const data = ref<T | null>(null) as any; const loading = ref(true); const error = ref<any>(null);
  async function load() { loading.value = data.value === null; error.value = null; try { data.value = await fn(); } catch (e) { error.value = e; } finally { loading.value = false; } }
  return { data, loading, error, load };
}
