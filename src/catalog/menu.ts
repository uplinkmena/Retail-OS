/**
 * Settings › «القايمة الجانبية»: the side-menu pages a business's owner hides from everyone (the menu itself is built in
 * web/src/shell/menu.ts). Never hidden: the first screen, and Settings, where the choice is undone.
 */
export const MENU_LOCKED = ['/', '/settings'];

/** What /me carries: the stored list, cleaned, never the locked pages. */
export function menuHidden(settings: any): string[] {
  const v = settings?.menu_hidden;
  return Array.isArray(v) ? v.filter((p) => typeof p === 'string' && /^\/[a-z0-9/_-]{0,80}$/.test(p) && !MENU_LOCKED.includes(p)) : [];
}
