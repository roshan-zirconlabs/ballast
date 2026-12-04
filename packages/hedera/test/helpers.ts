import { Long, ScheduleId, type Transaction, type TransactionReceipt } from '@hashgraph/sdk';
import type { FetchLike } from '../src/evm.js';
import type { TxRunner } from '../src/runner.js';

export const word = (n: bigint) => (n < 0n ? (1n << 256n) + n : n).toString(16).padStart(64, '0');

/** fetch stub: route(url, body) returns a JSON value, or a number for an HTTP error status. */
export function fakeFetch(route: (url: string, body: any) => unknown): FetchLike & { calls: { url: string; body: any }[] } {
  const calls: { url: string; body: any }[] = [];
  const fn = (async (url: string, init?: { body?: string }) => {
    const body = init?.body ? JSON.parse(init.body) : undefined;
    calls.push({ url, body });
    const r = route(url, body);
    if (typeof r === 'number') return { ok: false, status: r, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => r };
  }) as FetchLike & { calls: typeof calls };
  fn.calls = calls;
  return fn;
}

export function fakeRunner(receipt: Partial<{ scheduleId: string; topicSequenceNumber: number }>, consensusAt = '2026-12-04T00:00:00.000Z') {
  const txs: Transaction[] = [];
  const runner: TxRunner & { txs: Transaction[] } = {
    txs,
    async run(tx, opts) {
      txs.push(tx);
      const r = {
        scheduleId: receipt.scheduleId ? ScheduleId.fromString(receipt.scheduleId) : null,
        topicSequenceNumber: receipt.topicSequenceNumber != null ? Long.fromNumber(receipt.topicSequenceNumber) : null,
      } as unknown as TransactionReceipt;
      return { txId: '0.0.1001@1796000000.000000001', receipt: r, consensusAt: opts?.record ? consensusAt : undefined };
    },
  };
  return runner;
}
