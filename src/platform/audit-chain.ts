/** Pure helpers for the audit hash chain (no DB, no env) so they can be unit-tested and reused by verify. */
/** Deterministic JSON: keys sorted recursively, so a value round-tripped through jsonb hashes the same. */
export function stableStringify(v: any): string {
  if (v === null || v === undefined) return 'null';
  if (Array.isArray(v)) return '[' + v.map(stableStringify).join(',') + ']';
  if (v instanceof Date) return JSON.stringify(v.toISOString());
  if (typeof v === 'object') return '{' + Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => JSON.stringify(k) + ':' + stableStringify(v[k])).join(',') + '}';
  return JSON.stringify(v);
}
export type ChainRow = { at: string; tenant_id: string | null; actor_type: string; actor_id: string | null; actor_label: string; action: string; target_type: string | null; target_id: string | null; before: any; after: any; result: string; reason: string | null };
/** Canonical string used for the hash chain: prev_hash + the immutable content of the row. */
export function canonical(prev: string | null, r: ChainRow): string {
  return [prev || '', r.at, r.tenant_id || '', r.actor_type, r.actor_id || '', r.actor_label, r.action, r.target_type || '', r.target_id || '', stableStringify(r.before ?? null), stableStringify(r.after ?? null), r.result, r.reason || ''].join('\n');
}
/** Keep only the fields worth diffing (drop secrets and noise). */
export function snapshot(row: any, omit: string[] = []): any {
  if (!row) return null;
  const out: any = {};
  for (const [k, v] of Object.entries(row)) {
    if (omit.includes(k) || /hash|secret|password|token/i.test(k)) continue;
    out[k] = v;
  }
  return out;
}
