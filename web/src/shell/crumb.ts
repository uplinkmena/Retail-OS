import { ref, onUnmounted } from 'vue';
/** Label for the deepest breadcrumb, set by detail pages (e.g. a customer name) and cleared on leave. */
export const crumb = ref('');
export function useCrumb(get: () => string) {
  const stop = () => (crumb.value = '');
  onUnmounted(stop);
  return (v?: string) => (crumb.value = v ?? get());
}
