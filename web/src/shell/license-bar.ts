/** The licence warning at the top may be closed for the rest of the day (per PC); an ended or stopped licence always shows. */
const KEY = 'ros.lic-bar-hidden';
const today = () => new Date().toDateString();
export function licenseBarHidden(): boolean { try { return localStorage.getItem(KEY) === today(); } catch { return false; } }
export function hideLicenseBar() { try { localStorage.setItem(KEY, today()); } catch { /* shown again next time, nothing worse */ } }
