/** Minimal ABI helpers for the three read calls we make; no ethers dependency. */
import { SELECTORS } from './constants.js';

export type FetchLike = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{ ok: boolean; status: number; json(): Promise<any> }>;

/** 0.0.N → 20-byte long-zero EVM address (lowercase, 0x-prefixed). */
export function entityToEvm(id: string): string {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(id);
  if (!m) throw new Error(`bad entity id ${id}`);
  const [shard, realm, num] = [BigInt(m[1]!), BigInt(m[2]!), BigInt(m[3]!)];
  return '0x' + shard.toString(16).padStart(8, '0') + realm.toString(16).padStart(16, '0') + num.toString(16).padStart(16, '0');
}

const word = (n: bigint) => {
  if (n < 0n) throw new Error('negative uint');
  return n.toString(16).padStart(64, '0');
};
const addrWord = (a: string) => a.toLowerCase().replace(/^0x/, '').padStart(64, '0');

export function encodeGetAmountsOut(amountIn: bigint, path: string[]): string {
  return '0x' + SELECTORS.getAmountsOut + word(amountIn) + word(64n) + word(BigInt(path.length)) + path.map(addrWord).join('');
}
export function encodeGetRoundData(roundId: bigint): string {
  return '0x' + SELECTORS.getRoundData + word(roundId);
}
export const encodeLatestRoundData = () => '0x' + SELECTORS.latestRoundData;

function words(hex: string): bigint[] {
  const h = hex.replace(/^0x/, '');
  if (h.length === 0 || h.length % 64 !== 0) throw new Error(`bad ABI return (${h.length / 2} bytes)`);
  const out: bigint[] = [];
  for (let i = 0; i < h.length; i += 64) out.push(BigInt('0x' + h.slice(i, i + 64)));
  return out;
}
const toInt256 = (x: bigint) => (x >= 1n << 255n ? x - (1n << 256n) : x);

export interface RoundData { roundId: bigint; answer: bigint; startedAt: bigint; updatedAt: bigint; answeredInRound: bigint }
export function decodeRoundData(hex: string): RoundData {
  const w = words(hex);
  if (w.length < 5) throw new Error('bad round data');
  return { roundId: w[0]!, answer: toInt256(w[1]!), startedAt: w[2]!, updatedAt: w[3]!, answeredInRound: w[4]! };
}
export function decodeUintArray(hex: string): bigint[] {
  const w = words(hex);
  if (w.length < 2) throw new Error('truncated uint[]');
  const offset = Number(w[0]! / 32n);
  if (!Number.isInteger(offset) || offset < 0 || offset >= w.length) throw new Error('invalid uint[] offset');
  const len = Number(w[offset]!);
  if (!Number.isInteger(len) || len < 0 || offset + 1 + len > w.length) throw new Error('truncated uint[]');
  return w.slice(offset + 1, offset + 1 + len);
}

export class JsonRpc {
  private id = 0;
  constructor(private url: string, private fetchFn: FetchLike = fetch as unknown as FetchLike) {}
  async ethCall(to: string, data: string): Promise<string> {
    const init: Record<string, unknown> = {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++this.id, method: 'eth_call', params: [{ to, data }, 'latest'] }),
    };
    if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
      init.signal = AbortSignal.timeout(10_000);
    }
    const res = await this.fetchFn(this.url, init as { method?: string; headers?: Record<string, string>; body?: string });
    if (!res.ok) throw new Error(`json-rpc http ${res.status}`);
    const j = await res.json();
    if (j.error) throw new Error(`json-rpc error: ${j.error.message ?? JSON.stringify(j.error)}`);
    if (typeof j.result !== 'string') throw new Error('json-rpc: no result');
    return j.result;
  }
}
