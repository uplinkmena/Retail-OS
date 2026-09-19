<template><UiBadge :tone="tone" dot>{{ text }}</UiBadge></template>
<script setup lang="ts">
import { t as tr } from '../i18n';
import { computed } from 'vue';
import UiBadge from './UiBadge.vue';
const props = defineProps<{ status: string; kind?: 'user' | 'link' }>();
type Entry = [string, 'neutral' | 'primary' | 'success' | 'warning' | 'danger' | 'info' | 'accent'];
const MAP: Record<string, Entry> = {
  active: [tr('فعّال'), 'success'], suspended: [tr('موقوف'), 'danger'], archived: [tr('مؤرشف'), 'neutral'], invited: [tr('مدعو'), 'info'], pending: [tr('بانتظار التفعيل'), 'warning'], disabled: [tr('معطّل'), 'neutral'], inactive: [tr('غير فعّال'), 'neutral'], maintenance: [tr('صيانة'), 'warning'], failed: [tr('فشل'), 'danger'], revoked: [tr('ملغى'), 'neutral'], expired: [tr('منتهٍ'), 'neutral'],
  healthy: [tr('سليم'), 'success'], degraded: [tr('متدهور'), 'warning'], down: [tr('متوقف'), 'danger'], unknown: [tr('غير معروف'), 'neutral'],
  development: [tr('تطوير'), 'neutral'], staging: [tr('تجريب'), 'info'], production: [tr('إنتاج'), 'primary'], demo: [tr('عرض'), 'neutral'],
  ok: [tr('نجح'), 'success'], denied: [tr('مرفوض'), 'danger'],
  customer: [tr('عميل'), 'neutral'], internal: [tr('داخلي'), 'info'], partner: [tr('شريك'), 'neutral'],
  super_admin: [tr('مدير أعلى'), 'primary'], platform_admin: [tr('مدير المنصة'), 'info'], license_manager: [tr('مدير التراخيص'), 'info'], support: [tr('دعم'), 'neutral'], sales: [tr('مبيعات'), 'neutral'], finance: [tr('مالية'), 'neutral'], security_admin: [tr('مدير الأمان'), 'warning'], system_admin: [tr('مدير الأنظمة'), 'info'], developer: [tr('مطوّر'), 'neutral'], read_only: [tr('قراءة فقط'), 'neutral'], reseller_admin: [tr('مدير موزّع'), 'neutral'], customer_admin: [tr('مدير عميل'), 'neutral'],
  manual: [tr('يدوي'), 'neutral'], api: ['API', 'info'], sdk: ['SDK', 'info'],
};
const BY_KIND: Record<string, Record<string, Entry>> = {
  user: { owner: [tr('مالك'), 'primary'], admin: [tr('مدير'), 'info'], member: [tr('عضو'), 'neutral'], viewer: [tr('عارض'), 'neutral'] },
};
const entry = computed<Entry>(() => (props.kind && BY_KIND[props.kind]?.[props.status]) || MAP[props.status] || [props.status, 'neutral']);
const text = computed(() => entry.value[0]);
const tone = computed(() => entry.value[1]);
</script>
