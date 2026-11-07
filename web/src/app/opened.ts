/**
 * The page and the program's window on the shop's PC (desktop/shell/src/guard.rs): every time the system's page loads there, the
 * window waits to hear that the screen really opened, and opens it again clean when it does not. A browser has no window to tell.
 */

/** The app's own script this page was opened with (`index-<hash>`, the name /health says for the server's); none on the dev server. */
export function pageBuild(): string {
  const src = document.querySelector('script[type="module"][src*="/assets/index-"]')?.getAttribute('src') || '';
  return /\/assets\/(index-[\w-]+)\.js/.exec(src)?.[1] || '';
}

/**
 * The screen is up: the first screen opened, or a question is on it that waits for a person (the owner's password). Only the
 * window's own page says it: a receipt or a print copy is a page of the system too, but not the one the window watches.
 */
export function pageOpened() {
  const own = (window as any).__TAURI_INTERNALS__;
  if (!own?.invoke) return;
  Promise.resolve(own.invoke('page_ready', { build: pageBuild() || null, path: location.pathname })).catch(() => undefined);
}
