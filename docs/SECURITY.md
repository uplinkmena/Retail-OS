# Security

- **Isolation:** RLS (FORCE) on every store table + composite foreign keys + tenant filters in code. Queries without a store context see nothing. Tested in `tests/isolation.test.ts`.
- **Passwords:** scrypt with per-password salt; never returned by any API, never logged, never displayed. Temporary passwords are shown once and must be changed at first login.
- **Sessions:** httpOnly cookies, SameSite (Lax for stores, Strict for the platform), Secure over HTTPS, `session_version` revocation on password reset / disable / role change; everything reloaded per request.
- **Brute force:** per-IP login rate limits, 5-failure lockout (15 min), identical responses and timing for unknown stores/users.
- **CSRF:** same-origin check on every cookie-authenticated write.
- **RBAC:** 65 granular permissions checked on the server (`need()`), module gates (`needModule()`), branch scope, anti-escalation rules (see ARCHITECTURE.md).
- **Audit:** append-only, hash-chained per store, verifiable; platform actions logged separately and on the store.
- **Manager approval at the till:** a discount past the store's limit, a price override, a return or a void asks the manager for their own username and password (`POST /pos/authorize`). The server checks the permission and returns a 3-minute JWT naming exactly the actions allowed and the store it belongs to; the sale records who authorised it, and both the failed attempt and the approval are in the audit log. No shared PIN, no override that leaves no name behind.
- **Money is decided on the server:** prices, discounts, tax and change are recomputed from the catalogue on every sale — a price sent by the browser is only ever honoured as an override by someone allowed to override. Stock, payments, the customer's account and the shift move in one transaction or not at all.
- **The store's WhatsApp key** is sealed with AES-256-GCM (key derived from `SECRET_KEY`, or `JWT_SECRET` when the deployment has not set one) before it is stored, is opened only at the moment of sending or verifying, and is never returned by any route — the screens identify it by its first eight and last four characters. Unlinking deletes it and cancels everything still waiting.
- **The webhook is the one open door:** `POST /api/v1/wa/webhook/:tenant` names the store in the path but proves itself with an HMAC over the exact bytes received, signed with that store's own secret; signatures older than five minutes are refused, and a receipt can only ever touch a message that store itself sent.
- **Messages carry no decisions:** the dispatcher sends text a store wrote and a store's own data filled; a message sent by hand is previewed with the real figures first, is recorded with who sent it, and is subject to the same permissions (`campaign.send` to send, `template.manage` to change wording, `whatsapp.manage` to link or unlink a number).
- **Uploads:** size-limited, type-checked, decoded and re-encoded (no SVG, EXIF stripped); served with `nosniff`.
- **Headers:** CSP, frame-ancestors none, HSTS (HTTPS), Referrer-Policy, Permissions-Policy, `Cache-Control: no-store` on the API.
- **Secrets:** only in the server `.env` (600); `.env*` is git-ignored.
