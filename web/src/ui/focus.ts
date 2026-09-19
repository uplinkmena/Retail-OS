import { Ref } from 'vue';
const SEL = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
export function useFocusTrap(el: Ref<HTMLElement | null>) {
  let prev: Element | null = null;
  let handler: ((e: KeyboardEvent) => void) | null = null;
  return {
    activate() {
      prev = document.activeElement;
      const root = el.value;
      if (!root) return;
      const first = root.querySelector<HTMLElement>(SEL);
      (first || root).focus();
      handler = (e: KeyboardEvent) => {
        if (e.key !== 'Tab') return;
        const items = Array.from(root.querySelectorAll<HTMLElement>(SEL)).filter((i) => i.offsetParent !== null);
        if (!items.length) return;
        const a = items[0], z = items[items.length - 1];
        if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z.focus(); }
        else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); }
      };
      root.addEventListener('keydown', handler);
      document.body.style.overflow = 'hidden';
    },
    deactivate() {
      if (handler && el.value) el.value.removeEventListener('keydown', handler);
      document.body.style.overflow = '';
      (prev as HTMLElement | null)?.focus?.();
    },
  };
}
