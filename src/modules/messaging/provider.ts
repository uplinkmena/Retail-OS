/**
 * The seam between this system and whatever actually carries a message.
 *
 * Today there is one carrier — UPLINK WA, where each store has its own client and its own linked number —
 * but nothing above this file knows that. A provider either returns a message id or throws a SendError that
 * says whether trying again could possibly help; the outbox does the rest.
 */

export type SendInput = { to: string; text: string; reference?: string | null; name?: string | null; idempotencyKey: string };
export type SendResult = { providerMessageId: string | null; status: 'sent' | 'queued' };
export type VerifyResult = { ok: boolean; account?: any; accountName?: string | null; sandbox?: boolean; error?: string; code?: string };
/** What the carrier knows about a message it already took: WhatsApp reports back long after the send call. */
export type ProviderState = 'queued' | 'sent' | 'delivered' | 'read' | 'failed' | 'unknown';

export class SendError extends Error {
  constructor(public code: string, message: string, public retryable: boolean, public status?: number) {
    super(message);
  }
}

export interface MessagingProvider {
  readonly name: string;
  send(input: SendInput): Promise<SendResult>;
  /** Checks the credentials and comes back with who the key belongs to. Never throws. */
  verify(): Promise<VerifyResult>;
  /** Where a sent message got to. Never throws: an unknown answer just means "ask again later". */
  state(providerMessageId: string): Promise<{ state: ProviderState; error?: string | null }>;
  /** A one-time code to a customer's own WhatsApp: the carrier makes it, keeps it and checks it. */
  sendOtp(input: { to: string; name?: string | null; reference?: string | null }): Promise<{ requestId: string; expiresIn: number }>;
  verifyOtp(requestId: string, code: string): Promise<{ verified: boolean; attemptsLeft?: number }>;
}

export type Connection = { baseUrl: string; apiKey: string; sandbox?: boolean };

/** Codes where sending again later could work; everything else is a decision, not a hiccup. */
const RETRYABLE = new Set(['rate_limited', 'quota_exceeded', 'daily_cap_reached', 'channel_unavailable', 'send_failed', 'internal_error', 'network', 'timeout']);

const TIMEOUT_MS = 60_000;   // UPLINKO WA waits on the WhatsApp socket itself before it answers

export class UplinkWhatsAppProvider implements MessagingProvider {
  readonly name = 'uplink_wa';
  constructor(private conn: Connection) {}

  // UPLINK WA serves its customer API under /v1 (its console lives on /admin and /portal/api)
  private url(path: string) { return `${this.conn.baseUrl.replace(/\/+$/, '')}/v1${path}`; }

  private async call(path: string, init: RequestInit & { idempotencyKey?: string } = {}): Promise<{ status: number; body: any }> {
    const headers: Record<string, string> = { Authorization: `Bearer ${this.conn.apiKey}`, Accept: 'application/json' };
    if (init.body) headers['Content-Type'] = 'application/json';
    if (init.idempotencyKey) headers['Idempotency-Key'] = init.idempotencyKey;
    let res: Response;
    try {
      res = await fetch(this.url(path), { ...init, headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch (e: any) {
      const timeout = e?.name === 'TimeoutError' || e?.name === 'AbortError';
      throw new SendError(timeout ? 'timeout' : 'network', timeout ? 'UPLINKO WA did not answer in time' : `Could not reach UPLINKO WA: ${e?.message || e}`, true);
    }
    let body: any = null;
    try { body = await res.json(); } catch { body = null; }
    return { status: res.status, body };
  }

  private fail(status: number, body: any): never {
    const code = (body?.error as string) || (status >= 500 ? 'internal_error' : 'send_failed');
    const message = (body?.message as string) || `UPLINKO WA answered ${status}`;
    throw new SendError(code, message, RETRYABLE.has(code) || status >= 500 || status === 429, status);
  }

  async send(input: SendInput): Promise<SendResult> {
    const { status, body } = await this.call('/messages/send', {
      method: 'POST',
      idempotencyKey: input.idempotencyKey,
      body: JSON.stringify({ phone: input.to, text: input.text, reference: input.reference || undefined, name: input.name || undefined }),
    });
    if (status < 200 || status >= 300) this.fail(status, body);
    return { providerMessageId: body?.message_id ?? null, status: 'sent' };
  }

  async state(providerMessageId: string): Promise<{ state: ProviderState; error?: string | null }> {
    try {
      const { status, body } = await this.call(`/messages/${encodeURIComponent(providerMessageId)}`);
      if (status < 200 || status >= 300) return { state: 'unknown' };
      const s = String(body?.status || '');
      // UPLINK WA writes the WhatsApp receipt onto the message itself; anything else is still on its way
      const map: Record<string, ProviderState> = { queued: 'queued', sent: 'sent', delivered: 'delivered', read: 'read', failed: 'failed', rejected: 'failed' };
      return { state: map[s] || 'unknown', error: body?.error ?? null };
    } catch {
      return { state: 'unknown' };
    }
  }

  async sendOtp(input: { to: string; name?: string | null; reference?: string | null }): Promise<{ requestId: string; expiresIn: number }> {
    const { status, body } = await this.call('/otp/send', {
      method: 'POST',
      body: JSON.stringify({ phone: input.to, lang: 'ar', name: input.name || undefined, reference: input.reference || undefined }),
    });
    if (status < 200 || status >= 300) this.fail(status, body);
    return { requestId: String(body?.request_id), expiresIn: Number(body?.expires_in) || 300 };
  }

  async verifyOtp(requestId: string, code: string): Promise<{ verified: boolean; attemptsLeft?: number }> {
    const { status, body } = await this.call('/otp/verify', { method: 'POST', body: JSON.stringify({ request_id: requestId, code }) });
    if (status < 200 || status >= 300) this.fail(status, body);
    return { verified: !!body?.verified, attemptsLeft: body?.attempts_left === undefined ? undefined : Number(body.attempts_left) };
  }

  async verify(): Promise<VerifyResult> {
    try {
      const { status, body } = await this.call('/account');
      if (status === 401) return { ok: false, code: 'unauthorized', error: 'The key was refused by UPLINKO WA' };
      if (status < 200 || status >= 300) return { ok: false, code: (body?.error as string) || 'error', error: (body?.message as string) || `UPLINKO WA answered ${status}` };
      return { ok: true, account: body, accountName: body?.client?.name ?? null, sandbox: !!body?.sandbox };
    } catch (e: any) {
      return { ok: false, code: e?.code || 'network', error: e?.message || String(e) };
    }
  }
}

/** Tests (and only tests) swap the carrier out; production always builds the real one. */
type Factory = (conn: Connection) => MessagingProvider;
let factory: Factory | null = null;
export function useProviderFactory(f: Factory | null) { factory = f; }
export function providerFor(conn: Connection): MessagingProvider {
  return factory ? factory(conn) : new UplinkWhatsAppProvider(conn);
}
