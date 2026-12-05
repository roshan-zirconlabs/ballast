import { describe, expect, it } from 'vitest';
import {
  ContractExecuteTransaction, PrivateKey, ScheduleCreateTransaction, ScheduleSignTransaction,
  TopicMessageSubmitTransaction, Transaction,
} from '@hashgraph/sdk';
import type { SwapRequest } from '@ballast/core';
import { HederaAuditLog, decodeAuditMessage, encodeAuditMessage } from '../src/auditLog.js';
import { HederaSwapScheduler } from '../src/swapScheduler.js';
import { HederaPriceFeed } from '../src/priceFeed.js';
import { JsonRpc } from '../src/evm.js';
import { MirrorClient } from '../src/mirror.js';
import { buildScheduleSignTransaction, scheduleSignBase64 } from '../src/scheduleSign.js';
import { SELECTORS, TESTNET } from '../src/constants.js';
import { fakeFetch, fakeRunner, word } from './helpers.js';

const NOW = new Date('2026-12-04T12:00:00Z');
const NOW_S = Math.floor(NOW.getTime() / 1000);
const target = { routerId: '0.0.19264', whbarTokenId: '0.0.15058', usdcTokenId: '0.0.5449', treasuryId: '0.0.2002' };
const req: SwapRequest = { decisionId: 'd1', tinybarsIn: 21_000_000_000n, minUsdcOutUnits: 500_000_000n, deadline: NOW_S + 1800, memo: 'ballast d1' };
const mirrorTs = (d: Date) => `${Math.floor(d.getTime() / 1000)}.000000000`;

describe('HederaAuditLog', () => {
  it('submits the JSON envelope and maps the receipt', async () => {
    const runner = fakeRunner({ topicSequenceNumber: 42 }, '2026-12-04T12:00:01.000Z');
    const log = new HederaAuditLog(runner, '0.0.7000');
    const r = await log.publish({ type: 'decision', decisionId: 'd1', hash: 'ab'.repeat(32), verdict: 'convert', obligationId: 'o1' });
    expect(r).toEqual({ topicId: '0.0.7000', sequence: 42, consensusAt: '2026-12-04T12:00:01.000Z', txId: '0.0.1001@1796000000.000000001' });
    const tx = runner.txs[0] as TopicMessageSubmitTransaction;
    expect(tx).toBeInstanceOf(TopicMessageSubmitTransaction);
    expect(tx.topicId?.toString()).toBe('0.0.7000');
    const sent = Buffer.from(tx.getMessage()!).toString('utf8');
    expect(decodeAuditMessage(sent)).toMatchObject({ app: 'ballast', v: 1, type: 'decision', decisionId: 'd1', verdict: 'convert' });
  });
  it('refuses oversize messages instead of chunking', () => {
    expect(() => encodeAuditMessage({ type: 'policy', ens: 'x'.repeat(2000), status: 'active' })).toThrow(/1024/);
  });
  it('ignores non-Ballast topic messages', () => {
    expect(decodeAuditMessage('hello')).toBeNull();
    expect(decodeAuditMessage('{"type":"decision"}')).toBeNull();
  });
  it('reads history and verifies decision hashes from mirror node', async () => {
    const hash = 'cd'.repeat(32);
    const payload = Buffer.from(encodeAuditMessage({ type: 'decision', decisionId: 'd1', hash, verdict: 'convert', obligationId: 'o1' })).toString('base64');
    const badPayload = Buffer.from('not-ballast').toString('base64');
    const fetchFn = fakeFetch((url) => {
      if (url.includes('/messages/9')) return { consensus_timestamp: '1796400001.0', message: payload, sequence_number: 9 };
      if (url.includes('/messages')) return { messages: [
        { consensus_timestamp: '1796400000.0', message: badPayload, sequence_number: 8 },
        { consensus_timestamp: '1796400001.0', message: payload, sequence_number: 9 },
      ] };
      return 404;
    });
    const mirror = new MirrorClient('https://m', fetchFn);
    const log = new HederaAuditLog(fakeRunner({}), '0.0.7000');
    const hist = await log.readHistory(mirror, { limit: 10 });
    expect(hist).toHaveLength(1);
    expect(hist[0]!.receipt.sequence).toBe(9);
    expect((await log.verifyDecision(mirror, { id: 'd1', hash }, 9)).verified).toBe(true);
    expect((await log.verifyDecision(mirror, { id: 'd1', hash: 'ff'.repeat(32) }, 9)).verified).toBe(false);
  });
});

describe('HederaSwapScheduler.schedule', () => {
  const adminKey = PrivateKey.generateED25519().publicKey;
  const mk = () => {
    const runner = fakeRunner({ scheduleId: '0.0.9001' });
    const s = new HederaSwapScheduler({ runner, mirror: new MirrorClient('https://m', fakeFetch(() => 404)), target, adminKey, now: () => NOW });
    return { runner, s };
  };

  it('wraps router.swapExactETHForTokens with the TREASURY as payer', async () => {
    const { runner, s } = mk();
    const out = await s.schedule(req);
    expect(out.scheduleId).toBe('0.0.9001');
    expect(out.expiresAt).toBe(new Date((NOW_S + 1800) * 1000).toISOString()); // min(deadline, now+1h)

    const sc = runner.txs[0] as ScheduleCreateTransaction;
    expect(sc).toBeInstanceOf(ScheduleCreateTransaction);
    expect(sc.payerAccountId?.toString()).toBe('0.0.2002');
    expect(sc.waitForExpiry).toBe(false);
    expect(sc.getScheduleMemo).toBe('ballast d1');
    expect(sc.adminKey?.toString()).toBe(adminKey.toString());

    const inner = (sc as any)._scheduledTransaction as ContractExecuteTransaction;
    expect(inner).toBeInstanceOf(ContractExecuteTransaction);
    expect(inner.contractId?.toString()).toBe('0.0.19264');
    expect(inner.payableAmount?.toTinybars().toString()).toBe('21000000000');
    const data = Buffer.from(inner.functionParameters!).toString('hex');
    expect(data.slice(0, 8)).toBe(SELECTORS.swapExactETHForTokens);
    const w = (i: number) => data.slice(8 + i * 64, 8 + (i + 1) * 64);
    expect(w(0)).toBe(word(500_000_000n)); // amountOutMin
    expect(w(2)).toBe(word(0x7d2n)); // to = treasury long-zero
    expect(w(3)).toBe(word(BigInt(req.deadline)));
    expect(w(5)).toBe(word(0x3ad2n)); // path[0] = WHBAR
    expect(w(6)).toBe(word(0x1549n)); // path[1] = USDC
  });

  // regression (testnet 2026-12-04): paying the long-zero address of an ECDSA-alias account made the
  // pool's HTS transfer revert with "Safe token transfer failed!"; the alias works.
  it('sends USDC to the treasury EVM alias when the account has one', async () => {
    const alias = '0x78fab3a171b7528ea2dc06c9ffaf7f6b483b1409';
    const runner = fakeRunner({ scheduleId: '0.0.9001' });
    const mirror = new MirrorClient('https://m', fakeFetch((url) => (url.includes('/accounts/0.0.2002') ? { evm_address: alias } : 404)));
    const s = new HederaSwapScheduler({ runner, mirror, target, adminKey, now: () => NOW });
    await s.schedule(req);
    const inner = (runner.txs[0] as any)._scheduledTransaction as ContractExecuteTransaction;
    const data = Buffer.from(inner.functionParameters!).toString('hex');
    expect(data.slice(8 + 2 * 64, 8 + 3 * 64)).toBe(alias.slice(2).padStart(64, '0'));
  });

  it('caps expiry at 1h even with a far deadline', async () => {
    const { s } = mk();
    const out = await s.schedule({ ...req, deadline: NOW_S + 86_400 });
    expect(out.expiresAt).toBe(new Date((NOW_S + 3600) * 1000).toISOString());
  });

  it('rejects unsafe requests before touching the network', async () => {
    const { runner, s } = mk();
    await expect(s.schedule({ ...req, tinybarsIn: 0n })).rejects.toThrow();
    await expect(s.schedule({ ...req, minUsdcOutUnits: 0n })).rejects.toThrow(/slippage/);
    await expect(s.schedule({ ...req, deadline: NOW_S })).rejects.toThrow(/deadline/);
    const capped = new HederaSwapScheduler({ runner, mirror: new MirrorClient('https://m', fakeFetch(() => 404)), target, maxTinybarsIn: 1n, now: () => NOW });
    await expect(capped.schedule(req)).rejects.toThrow(/cap/);
    expect(runner.txs).toHaveLength(0);
  });
  it('refuses silent long-zero fallback when mirror reports ECDSA account without EVM alias', async () => {
    const mirror = new MirrorClient('https://m', fakeFetch(() => ({ evm_address: null, key: { _type: 'ECDSA_SECP256K1' } })));
    const s = new HederaSwapScheduler({ runner: fakeRunner({ scheduleId: '0.0.9001' }), mirror, target, now: () => NOW });
    await expect(s.schedule(req)).rejects.toThrow(/refusing long-zero/);
  });
  it('cancels a pending schedule via ScheduleDeleteTransaction', async () => {
    const runner = fakeRunner({});
    const s = new HederaSwapScheduler({ runner, mirror: new MirrorClient('https://m', fakeFetch(() => 404)), target, adminKey, now: () => NOW });
    const out = await s.cancel('0.0.9001');
    expect(out.txId).toBe('0.0.1001@1796000000.000000001');
    expect(runner.txs).toHaveLength(1);
  });
});

describe('HederaSwapScheduler.status (mirror node → ExecState)', () => {
  const hcs = { topicId: '0.0.7000', sequence: 3, consensusAt: 'x', txId: 'y' };
  const sched = (over: object) => ({
    schedule_id: '0.0.9001', deleted: false, executed_timestamp: null, expiration_time: mirrorTs(new Date(NOW.getTime() + 600_000)),
    consensus_timestamp: mirrorTs(new Date(NOW.getTime() - 60_000)), payer_account_id: '0.0.2002', ...over,
  });
  const mk = (schedule: unknown, txs: unknown[] = []) => {
    const fetchFn = fakeFetch((url) => (url.includes('/schedules/') ? schedule : url.includes('/transactions?') ? { transactions: txs } : 404));
    const s = new HederaSwapScheduler({ runner: fakeRunner({}), mirror: new MirrorClient('https://m', fetchFn), target, now: () => NOW });
    s.attachHcs('0.0.9001', hcs);
    return s;
  };

  it('pending → awaiting_signature with expiry and linked HCS receipt', async () => {
    const st = await mk(sched({})).status('0.0.9001');
    expect(st).toEqual({ s: 'awaiting_signature', hcs, scheduleId: '0.0.9001', expiresAt: new Date(NOW.getTime() + 600_000).toISOString() });
  });
  it('past expiry → expired; default 30 min when expiration_time is null', async () => {
    expect((await mk(sched({ expiration_time: mirrorTs(new Date(NOW.getTime() - 1000)) })).status('0.0.9001')).s).toBe('expired');
    const old = sched({ expiration_time: null, consensus_timestamp: mirrorTs(new Date(NOW.getTime() - 31 * 60_000)) });
    expect((await mk(old).status('0.0.9001')).s).toBe('expired');
  });
  it('deleted → rejected', async () => {
    expect((await mk(sched({ deleted: true })).status('0.0.9001')).s).toBe('rejected');
  });
  it('executed SUCCESS → executed with USDC credited to treasury', async () => {
    const st = await mk(sched({ executed_timestamp: '1796400000.1' }), [
      { consensus_timestamp: '1796400000.1', transaction_id: '0.0.2002-1796399999-1', name: 'CONTRACTCALL', result: 'SUCCESS', scheduled: true,
        token_transfers: [
          { token_id: '0.0.5449', account: '0.0.2002', amount: 512_345_678 },
          { token_id: '0.0.5449', account: '0.0.99999', amount: -512_345_678 },
          { token_id: '0.0.15058', account: '0.0.99999', amount: 21_000_000_000 },
        ] },
    ]).status('0.0.9001');
    expect(st).toEqual({ s: 'executed', hcs, scheduleId: '0.0.9001', txId: '0.0.2002-1796399999-1', usdcOut: '512345678' });
  });
  // regression (testnet 2026-12-04): HTS transfers made inside the router call are not in token_transfers,
  // only in the ERC-20 Transfer logs; status() reported usdcOut "0" for a real 2.500310 USDC swap.
  it('executed swap reads USDC from Transfer logs when token_transfers is empty', async () => {
    const alias = '78fab3a171b7528ea2dc06c9ffaf7f6b483b1409';
    const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
    const fetchFn = fakeFetch((url) => {
      if (url.includes('/schedules/')) return sched({ executed_timestamp: '1796400000.1' });
      if (url.includes('/transactions?')) return { transactions: [{ consensus_timestamp: '1796400000.1', transaction_id: 't', name: 'CONTRACTCALL', result: 'SUCCESS', scheduled: true, token_transfers: [] }] };
      if (url.includes('/accounts/0.0.2002')) return { evm_address: `0x${alias}` };
      if (url.includes('/contracts/results/logs')) return { logs: [
        { address: '0x0000000000000000000000000000000000001549', topics: [TRANSFER, '0x' + '0'.repeat(24) + '87664e55d9606657f049139ff654390a72657667', '0x' + '0'.repeat(24) + alias], data: '0x' + (2_500_310).toString(16) },
        { address: '0x0000000000000000000000000000000000003ad2', topics: [TRANSFER, '0x0', '0x' + '0'.repeat(24) + alias], data: '0x5f5e100' },
      ] };
      return 404;
    });
    const s = new HederaSwapScheduler({ runner: fakeRunner({}), mirror: new MirrorClient('https://m', fetchFn), target, now: () => NOW });
    expect((await s.status('0.0.9001')).s === 'executed' && (await s.status('0.0.9001') as any).usdcOut).toBe('2500310');
  });

  it('executed with revert → failed with network result code and EVM revert detail when available', async () => {
    const fetchFn = fakeFetch((url) => {
      if (url.includes('/schedules/')) return sched({ executed_timestamp: '1796400000.1' });
      if (url.includes('/transactions?')) return { transactions: [{ consensus_timestamp: '1796400000.1', transaction_id: 't', name: 'CONTRACTCALL', result: 'CONTRACT_REVERT_EXECUTED', scheduled: true }] };
      if (url.includes('/contracts/results?')) return { results: [{ result: 'CONTRACT_REVERT_EXECUTED', error_message: 'INSUFFICIENT_OUTPUT_AMOUNT' }] };
      return 404;
    });
    const s = new HederaSwapScheduler({ runner: fakeRunner({}), mirror: new MirrorClient('https://m', fetchFn), target, now: () => NOW });
    const st = await s.status('0.0.9001');
    expect(st).toEqual({ s: 'failed', reason: 'CONTRACT_REVERT_EXECUTED: INSUFFICIENT_OUTPUT_AMOUNT', scheduleId: '0.0.9001', txId: 't' });
  });
  it('unknown schedule → failed; just-created (mirror lag) → scheduled', async () => {
    expect((await mk(404).status('0.0.1')).s).toBe('failed');
    const runner = fakeRunner({ scheduleId: '0.0.9001' });
    const s = new HederaSwapScheduler({ runner, mirror: new MirrorClient('https://m', fakeFetch(() => 404)), target, now: () => NOW });
    await s.schedule(req);
    expect((await s.status('0.0.9001')).s).toBe('scheduled');
  });
  it('mirror HTTP errors propagate (not silently mapped to a state)', async () => {
    await expect(mk(503).status('0.0.9001')).rejects.toThrow(/503/);
  });
});

describe('HederaPriceFeed', () => {
  const feed = TESTNET.chainlinkHbarUsd;
  const phase = 1n << 64n;
  const round = (id: bigint, answer: bigint, updatedAt: number) => '0x' + word(id) + word(answer) + word(BigInt(updatedAt)) + word(BigInt(updatedAt)) + word(id);
  const mk = (rounds: Map<bigint, string>, latestId: bigint) => {
    const fetchFn = fakeFetch((url, body) => {
      if (url.includes('/balances')) return { balances: [{ account: '0.0.2002', balance: 250_000_000_000, tokens: [{ token_id: '0.0.5449', balance: 12_500_000 }] }] };
      const { to, data } = body.params[0];
      if (data.startsWith('0x' + SELECTORS.getAmountsOut)) {
        expect(to).toBe('0x0000000000000000000000000000000000004b40');
        return { result: '0x' + word(32n) + word(2n) + word(100_000_000n) + word(2_503_499n) };
      }
      expect(to).toBe(feed);
      if (data === '0x' + SELECTORS.latestRoundData) return { result: rounds.get(latestId) };
      const id = BigInt('0x' + data.slice(10));
      return rounds.has(id) ? { result: rounds.get(id) } : { error: { message: 'revert' } };
    });
    return new HederaPriceFeed({
      rpc: new JsonRpc('https://rpc', fetchFn), mirror: new MirrorClient('https://m', fetchFn),
      target: { chainlinkHbarUsd: feed, ...target }, now: () => NOW,
    });
  };

  it('builds a snapshot from oracle, pool quote and mirror balances', async () => {
    const r = new Map([
      [phase + 10n, round(phase + 10n, 5_000_000n, NOW_S - 300)],
      [phase + 9n, round(phase + 9n, 4_900_000n, NOW_S - 3600)],
      [phase + 8n, round(phase + 8n, 5_100_000n, NOW_S - 40_000)],
      [phase + 7n, round(phase + 7n, 4_000_000n, NOW_S - 90_000)], // before the window start: included as the opening price
      [phase + 6n, round(phase + 6n, 1n, NOW_S - 200_000)], // must not be read
    ]);
    const m = await mk(r, phase + 10n).snapshot();
    expect(m.oracleUsdPerHbar).toBe(0.05);
    expect(m.oracleUpdatedAt).toBe(new Date((NOW_S - 300) * 1000).toISOString());
    expect(m.poolUsdPerHbar).toBeCloseTo(2.503499, 6);
    expect(m.treasuryHbar).toBe(2500);
    expect(m.treasuryUsdc).toBe(12.5);
    expect(m.vol24hPct).toBe(22); // (5.1 − 4.0) / 5.0
    expect(m.asOf).toBe(NOW.toISOString());
  });

  it('falls back to the 0.5% deviation threshold when only one round is available', async () => {
    const r = new Map([[phase + 1n, round(phase + 1n, 5_000_000n, NOW_S - 300)]]);
    expect((await mk(r, phase + 1n).snapshot()).vol24hPct).toBe(0.5);
  });

  it('reports a non-positive oracle answer as 0 so the calculator refuses', async () => {
    const r = new Map([[phase + 3n, round(phase + 3n, 0n, NOW_S)]]);
    expect((await mk(r, phase + 3n).snapshot()).oracleUsdPerHbar).toBe(0);
  });
});

describe('ScheduleSign bytes for the wallet', () => {
  it('builds a frozen, unsigned ScheduleSign paid by the treasury', () => {
    const b64 = scheduleSignBase64({ scheduleId: '0.0.9001', payerAccountId: '0.0.2002' });
    const tx = Transaction.fromBytes(Buffer.from(b64, 'base64')) as ScheduleSignTransaction;
    expect(tx).toBeInstanceOf(ScheduleSignTransaction);
    expect(tx.scheduleId?.toString()).toBe('0.0.9001');
    expect(tx.transactionId?.accountId?.toString()).toBe('0.0.2002');
    expect(tx.nodeAccountIds?.map(String)).toEqual(['0.0.3', '0.0.4', '0.0.5']);
    expect(tx.isFrozen()).toBe(true);
    const signed = (tx as any)._signedTransactions.list as { sigMap?: { sigPair?: unknown[] } }[];
    expect(signed.length).toBe(3);
    expect(signed.every((x) => !x.sigMap?.sigPair?.length)).toBe(true);
    expect(buildScheduleSignTransaction({ scheduleId: '0.0.9001', payerAccountId: '0.0.2002', nodeAccountIds: ['0.0.7'] }).nodeAccountIds?.map(String)).toEqual(['0.0.7']);
  });
});
