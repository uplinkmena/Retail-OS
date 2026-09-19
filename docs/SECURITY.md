# Security

- **Isolation:** RLS (FORCE) on every store table + composite foreign keys + tenant filters in code. Queries without a store context see nothing. Tested in `tests/isolation.test.ts`.
- **Passwords:** scrypt with per-password salt; never returned by any API, never logged, never displayed. Temporary passwords are shown once and must be changed at first login.
- **Sessions:** httpOnly cookies, SameSite (Lax for stores, Strict for the platform), Secure over HTTPS, `session_version` revocation on password reset / disable / role change; everything reloaded per request.
- **Brute force:** per-IP login rate limits, 5-failure lockout (15 min), identical responses and timing for unknown stores/users.
- **CSRF:** same-origin check on every cookie-authenticated write.
- **RBAC:** 65 granular permissions checked on the server (`need()`), module gates (`needModule()`), branch scope, anti-escalation rules (see ARCHITECTURE.md).
- **Audit:** append-only, hash-chained per store, verifiable; platform actions logged separately and on the store.
- **Uploads:** size-limited, type-checked, decoded and re-encoded (no SVG, EXIF stripped); served with `nosniff`.
- **Headers:** CSP, frame-ancestors none, HSTS (HTTPS), Referrer-Policy, Permissions-Policy, `Cache-Control: no-store` on the API.
- **Secrets:** only in the server `.env` (600); `.env*` is git-ignored.
