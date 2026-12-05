import type { FetchLike } from './evm.js';

export interface MirrorSchedule {
  schedule_id: string;
  deleted: boolean;
  executed_timestamp: string | null;
  expiration_time: string | null;
  consensus_timestamp: string;
  payer_account_id: string | null;
  memo?: string;
  signatures?: { public_key_prefix: string; type: string }[];
}
export interface MirrorTransaction {
  consensus_timestamp: string;
  transaction_id: string;
  name: string;
  result: string;
  scheduled: boolean;
  token_transfers?: { token_id: string; account: string; amount: number | string }[];
  transfers?: { account: string; amount: number | string }[];
}
export interface MirrorBalance { balance: number | string; tokens: { token_id: string; balance: number | string }[] }

export interface MirrorTopicMessage {
  consensus_timestamp: string;
  message: string;
  sequence_number: number;
}
export interface MirrorContractResult {
  result?: string;
  error_message?: string | null;
  hash?: string;
}
export interface MirrorAccountInfo {
  evm_address?: string | null;
  key?: { _type?: string } | null;
}

const RETRYABLE_HTTP = new Set([429, 502, 503, 504]);

/** Thin read-only client for the public Hedera mirror node REST API. */
export class MirrorClient {
  constructor(private base: string, private fetchFn: FetchLike = fetch as unknown as FetchLike) {}

  private async get<T>(path: string): Promise<T | null> {
    let lastStatus = 0;
    for (let attempt = 0; attempt < 2; attempt++) {
      const init: Record<string, unknown> = { headers: { accept: 'application/json' } };
      if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
        init.signal = AbortSignal.timeout(10_000);
      }
      const res = await this.fetchFn(`${this.base}${path}`, init as { headers?: Record<string, string> });
      if (res.status === 404) return null;
      if (res.ok) return (await res.json()) as T;
      lastStatus = res.status;
      if (!RETRYABLE_HTTP.has(res.status) || attempt === 1) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error(`mirror ${path} → http ${lastStatus}`);
  }

  getSchedule(id: string) {
    return this.get<MirrorSchedule>(`/api/v1/schedules/${encodeURIComponent(id)}`);
  }
  async getTransactionsAt(timestamp: string): Promise<MirrorTransaction[]> {
    const r = await this.get<{ transactions: MirrorTransaction[] }>(`/api/v1/transactions?timestamp=${encodeURIComponent(timestamp)}`);
    return r?.transactions ?? [];
  }
  async getContractResultAt(timestamp: string): Promise<MirrorContractResult | null> {
    const r = await this.get<{ results?: MirrorContractResult[] }>(
      `/api/v1/contracts/results?timestamp=${encodeURIComponent(timestamp)}`,
    );
    return r?.results?.[0] ?? null;
  }
  async getBalance(accountId: string): Promise<MirrorBalance | null> {
    const r = await this.get<{ balances: (MirrorBalance & { account: string })[] }>(`/api/v1/balances?account.id=${encodeURIComponent(accountId)}`);
    return r?.balances?.[0] ?? null;
  }
  async getTokenBalance(accountId: string, tokenId: string): Promise<string | null> {
    const r = await this.get<{ tokens?: { token_id: string; balance: number | string }[] }>(
      `/api/v1/accounts/${encodeURIComponent(accountId)}/tokens?token.id=${encodeURIComponent(tokenId)}`,
    );
    const hit = r?.tokens?.find((t) => t.token_id === tokenId);
    return hit ? String(hit.balance) : null;
  }
  /** EVM logs emitted at a consensus timestamp (HTS transfers inside contracts appear only here). */
  async getLogsAt(timestamp: string): Promise<{ address: string; topics: string[]; data: string }[]> {
    const r = await this.get<{ logs: { address: string; topics: string[]; data: string }[] }>(
      `/api/v1/contracts/results/logs?timestamp=${encodeURIComponent(timestamp)}`,
    );
    return r?.logs ?? [];
  }
  getAccountInfo(accountId: string): Promise<MirrorAccountInfo | null> {
    return this.get<MirrorAccountInfo>(`/api/v1/accounts/${encodeURIComponent(accountId)}`);
  }
  /** The account's EVM address: its alias for ECDSA-alias accounts, else the long-zero form. */
  async getEvmAddress(accountId: string): Promise<string | null> {
    const r = await this.getAccountInfo(accountId);
    const a = r?.evm_address?.toLowerCase();
    return a && /^0x[0-9a-f]{40}$/.test(a) ? a : null;
  }
  async getTopicMessage(topicId: string, sequence: number) {
    return this.get<MirrorTopicMessage>(
      `/api/v1/topics/${encodeURIComponent(topicId)}/messages/${sequence}`,
    );
  }
  async getTopicMessages(
    topicId: string,
    opts: { sequenceGte?: number; limit?: number; order?: 'asc' | 'desc' } = {},
  ): Promise<MirrorTopicMessage[]> {
    const q = new URLSearchParams();
    if (opts.sequenceGte !== undefined) q.set('sequencenumber', `gte:${opts.sequenceGte}`);
    if (opts.limit !== undefined) q.set('limit', String(opts.limit));
    if (opts.order) q.set('order', opts.order);
    const qs = q.toString();
    const r = await this.get<{ messages?: MirrorTopicMessage[] }>(
      `/api/v1/topics/${encodeURIComponent(topicId)}/messages${qs ? `?${qs}` : ''}`,
    );
    return r?.messages ?? [];
  }
}

/** "1796365977.339233508" → ISO string (ms precision). */
export function mirrorTsToIso(ts: string): string {
  if (!/^\d+(?:\.\d+)?$/.test(ts)) throw new Error(`invalid mirror timestamp: ${ts}`);
  const [s, ns = '0'] = ts.split('.');
  const ms = Number(s) * 1000 + Math.floor(Number(ns.padEnd(9, '0').slice(0, 9)) / 1e6);
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) throw new Error(`invalid mirror timestamp: ${ts}`);
  return d.toISOString();
}
