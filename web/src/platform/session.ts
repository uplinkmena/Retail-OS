import { ref } from 'vue';
import { api } from '../api';
import { applyTheme } from '../theme';

/** The UPLINKO operator using the platform console. The console always uses the «الوردية» look in UPLINKO blue. */
export const platformMe = ref<any>(null);
export async function loadPlatformMe() {
  try { platformMe.value = (await api.get('/api/v1/platform/me')).admin; } catch { platformMe.value = null; }
  if (platformMe.value) applyTheme({ look: 'wardiya', mode: 'dark', brand: '#3D8BFF' }, false);
  return platformMe.value;
}
