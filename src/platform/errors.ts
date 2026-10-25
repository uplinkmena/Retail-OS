export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public messageAr?: string, public details?: any) {
    super(message);
  }
}
export const errors = {
  unauthorized: (m = 'Authentication required') => new ApiError(401, 'unauthorized', m, 'يلزم تسجيل الدخول'),
  badLogin: () => new ApiError(401, 'bad_credentials', 'Wrong store, username or password', 'بيانات الدخول غير صحيحة'),
  locked: (minutes: number) => new ApiError(429, 'locked', `Too many failed attempts. Try again in ${minutes} minutes.`, `محاولات خاطئة كثيرة. حاول بعد ${minutes} دقيقة.`),
  storeInactive: () => new ApiError(403, 'store_inactive', 'This store is suspended', 'هذا المتجر موقوف حاليًا. تواصل مع UPLINKO.'),
  forbidden: (m = 'Not allowed', perm?: string) => new ApiError(403, 'forbidden', perm ? `${m} (requires ${perm})` : m, 'ليس لديك صلاحية لهذا الإجراء'),
  /** A refusal with its own words in both languages (forbidden() is for a missing permission). */
  denied: (m: string, ar: string) => new ApiError(403, 'forbidden', m, ar),
  moduleOff: (mod: string) => new ApiError(403, 'module_disabled', `Module ${mod} is not enabled for this store`, 'هذه الخاصية غير مفعّلة لمتجرك'),
  notFound: (what = 'Resource') => new ApiError(404, 'not_found', `${what} not found`, 'غير موجود'),
  conflict: (m: string, ar = 'تعارض في البيانات') => new ApiError(409, 'conflict', m, ar),
  validation: (m: string, ar = 'بيانات غير صحيحة') => new ApiError(400, 'validation_error', m, ar),
  rateLimited: (m = 'Too many requests. Try again shortly.') => new ApiError(429, 'rate_limited', m, 'طلبات كثيرة، حاول بعد قليل'),
  apiKeyRevoked: (m = 'This API key was revoked') => new ApiError(401, 'api_key_revoked', m, 'مفتاح الربط ده اتلغى'),
  apiKeyExpired: () => new ApiError(401, 'api_key_expired', 'This API key has expired', 'مفتاح الربط ده انتهت صلاحيته'),
  /** An API with no counter is an API with no limit, so a counter we cannot read is a closed door. */
  quotaUnavailable: () => new ApiError(503, 'quota_unavailable', 'The rate counter is unavailable', 'مش قادرين نحسب حد الاستخدام دلوقتي — جرّب كمان شوية'),
  state: (m: string, ar = 'الحالة الحالية لا تسمح بهذا الإجراء') => new ApiError(409, 'invalid_state', m, ar),
  csrf: () => new ApiError(403, 'csrf', 'Cross-site request rejected', 'طلب مرفوض من مصدر خارجي'),
  tooLarge: (m = 'File is too large') => new ApiError(413, 'too_large', m, 'الملف أكبر من المسموح'),
  badMedia: () => new ApiError(415, 'unsupported_media', 'Only JPEG, PNG, WebP or GIF images are accepted', 'الصيغ المسموحة: JPEG أو PNG أو WebP أو GIF'),
};
