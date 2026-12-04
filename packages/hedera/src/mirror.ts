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

/** Thin read-only client for the public Hedera mirror node REST API. */
export class MirrorClient {
  constructor(private base: string, private fetchFn: FetchLike = fetch as unknown as FetchLike) {}

  private async get<T>(path: string): Promise<T | null> {
    const res = await this.fetchFn(`${this.base}${path}`, { headers: { accept: 'application/json' } });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`mirror ${path} → http ${res.status}`);
    return (await res.json()) as T;
  }

  getSchedule(id: string) {
    return this.get<MirrorSchedule>(`/api/v1/schedules/${encodeURIComponent(id)}`);
  }
  async getTransactionsAt(timestamp: string): Promise<MirrorTransaction[]> {
    const r = await this.get<{ transactions: MirrorTransaction[] }>(`/api/v1/transactions?timestamp=${encodeURIComponent(timestamp)}`);
    return r?.transactions ?? [];
  }
  async getBalance(accountId: string): Promise<MirrorBalance | null> {
    const r = await this.get<{ balances: (MirrorBalance & { account: string })[] }>(`/api/v1/balances?account.id=${encodeURIComponent(accountId)}`);
    return r?.balances?.[0] ?? null;
  }
  /** EVM logs emitted at a consensus timestamp (HTS transfers inside contracts appear only here). */
  async getLogsAt(timestamp: string): Promise<{ address: string; topics: string[]; data: string }[]> {
    const r = await this.get<{ logs: { address: string; topics: string[]; data: string }[] }>(
      `/api/v1/contracts/results/logs?timestamp=${encodeURIComponent(timestamp)}`,
    );
    return r?.logs ?? [];
  }
  /** The account's EVM address: its alias for ECDSA-alias accounts, else the long-zero form. */
  async getEvmAddress(accountId: string): Promise<string | null> {
    const r = await this.get<{ evm_address?: string | null }>(`/api/v1/accounts/${encodeURIComponent(accountId)}`);
    const a = r?.evm_address?.toLowerCase();
    return a && /^0x[0-9a-f]{40}$/.test(a) ? a : null;
  }
  async getTopicMessage(topicId: string, sequence: number) {
    return this.get<{ consensus_timestamp: string; message: string; sequence_number: number }>(
      `/api/v1/topics/${encodeURIComponent(topicId)}/messages/${sequence}`,
    );
  }
}

/** "1796365977.339233508" → ISO string (ms precision). */
export function mirrorTsToIso(ts: string): string {
  const [s, ns = '0'] = ts.split('.');
  const ms = Number(s) * 1000 + Math.floor(Number(ns.padEnd(9, '0')) / 1e6);
  return new Date(ms).toISOString();
}
