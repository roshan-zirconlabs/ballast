import {
  AccountId, ContractExecuteTransaction, ContractFunctionParameters, ContractId, Hbar, Long,
  ScheduleCreateTransaction, ScheduleDeleteTransaction, ScheduleId, Timestamp, TokenId, type Key,
} from '@hashgraph/sdk';
import type { ExecState, HcsReceipt, SwapRequest, SwapScheduler } from '@ballast/core';
import { DEFAULT_SCHEDULE_EXPIRY_SEC } from './constants.js';
import { mirrorTsToIso, type MirrorClient } from './mirror.js';
import type { TxRunner } from './runner.js';

export interface SwapTarget {
  routerId: string;
  whbarTokenId: string;
  usdcTokenId: string;
  /** pays the HBAR, receives the USDC, and must sign */
  treasuryId: string;
  /** EVM address to receive the USDC; for ECDSA accounts with an alias use the alias (0x…), not the long-zero form */
  recipientEvm?: string;
}

export interface HederaSwapSchedulerOptions {
  runner: TxRunner;
  mirror: MirrorClient;
  target: SwapTarget;
  /** admin key lets the operator cancel (ScheduleDelete) a pending swap; it cannot execute it */
  adminKey?: Key;
  gas?: number;
  /** cap on how long a schedule may wait for the human, seconds (default 1h) */
  maxExpirySec?: number;
  /** defence in depth on top of core's calculator; refuse anything above this */
  maxTinybarsIn?: bigint;
  now?: () => Date;
}

/** Router gas limit. Hedera charges ≥80% of the limit, so keep it close to need (V1 HBAR→token swap). */
export const DEFAULT_SWAP_GAS = 400_000;

const NO_HCS: HcsReceipt = { topicId: '', sequence: 0, consensusAt: '', txId: '' };

const toLong = (x: bigint) => {
  if (x < 0n || x > 0x7fff_ffff_ffff_ffffn) throw new Error(`uint exceeds signed 64-bit Long: ${x}`);
  return Long.fromString(x.toString());
};

/** The inner contract call: router.swapExactETHForTokens(minOut, [WHBAR, USDC], treasury, deadline) with HBAR value. */
export function buildSwapCall(req: SwapRequest, t: SwapTarget, gas = DEFAULT_SWAP_GAS): ContractExecuteTransaction {
  const path = [TokenId.fromString(t.whbarTokenId).toSolidityAddress(), TokenId.fromString(t.usdcTokenId).toSolidityAddress()];
  const params = new ContractFunctionParameters()
    .addUint256(toLong(req.minUsdcOutUnits))
    .addAddressArray(path)
    .addAddress(t.recipientEvm ?? AccountId.fromString(t.treasuryId).toSolidityAddress())
    .addUint256(toLong(BigInt(req.deadline)));
  return new ContractExecuteTransaction()
    .setContractId(ContractId.fromString(t.routerId))
    .setGas(gas)
    .setPayableAmount(Hbar.fromTinybars(toLong(req.tinybarsIn)))
    .setFunction('swapExactETHForTokens', params);
}

/**
 * Creates a Hedera scheduled transaction wrapping the SaucerSwap swap with the TREASURY as payer.
 * The operator (agent) submits and pays for the ScheduleCreate, but the inner swap needs the treasury
 * key — it executes only when the human co-signs with ScheduleSign.
 */
export class HederaSwapScheduler implements SwapScheduler {
  private created = new Map<string, { expiresAt: string }>();
  private receipts = new Map<string, HcsReceipt>();
  private resolvedAlias: string | null = null;
  private now: () => Date;

  constructor(private o: HederaSwapSchedulerOptions) {
    this.now = o.now ?? (() => new Date());
  }

  /** Link the decision's HCS receipt so status() can report it (ExecState requires it). */
  attachHcs(scheduleId: string, receipt: HcsReceipt) {
    this.receipts.set(scheduleId, receipt);
  }

  async schedule(req: SwapRequest) {
    const nowSec = Math.floor(this.now().getTime() / 1000);
    if (req.tinybarsIn <= 0n) throw new Error('tinybarsIn must be > 0');
    if (req.minUsdcOutUnits <= 0n) throw new Error('minUsdcOutUnits must be > 0 (no unbounded slippage)');
    if (this.o.maxTinybarsIn !== undefined && req.tinybarsIn > this.o.maxTinybarsIn) throw new Error('tinybarsIn above scheduler cap');
    if (!Number.isInteger(req.deadline) || req.deadline <= nowSec + 60) throw new Error('deadline must be > now + 60s');

    const expiresSec = Math.min(req.deadline, nowSec + (this.o.maxExpirySec ?? 3600));
    const expiresAt = new Date(expiresSec * 1000).toISOString();
    const memo = truncateUtf8(req.memo || `ballast ${req.decisionId}`, 100);

    // ECDSA-alias accounts must receive at their alias; the long-zero address makes the pool's
    // HTS transfer fail ("Safe token transfer failed!", seen on testnet 2026-12-04).
    let recipientEvm = this.o.target.recipientEvm ?? this.resolvedAlias ?? undefined;
    if (!recipientEvm) {
      const info = await this.o.mirror.getAccountInfo(this.o.target.treasuryId);
      const alias = info?.evm_address?.toLowerCase();
      if (alias && /^0x[0-9a-f]{40}$/.test(alias)) {
        recipientEvm = alias;
        this.resolvedAlias = alias;
      } else if (info?.key?._type === 'ECDSA_SECP256K1') {
        throw new Error(`treasury ${this.o.target.treasuryId} is ECDSA but mirror returned no EVM alias (refusing long-zero)`);
      }
    }
    const target = recipientEvm ? { ...this.o.target, recipientEvm } : this.o.target;

    const tx = new ScheduleCreateTransaction()
      .setScheduledTransaction(buildSwapCall(req, target, this.o.gas))
      .setPayerAccountId(AccountId.fromString(this.o.target.treasuryId))
      .setExpirationTime(Timestamp.fromDate(new Date(expiresSec * 1000)))
      .setWaitForExpiry(false)
      .setScheduleMemo(memo);
    if (this.o.adminKey) tx.setAdminKey(this.o.adminKey);

    const { txId, receipt } = await this.o.runner.run(tx);
    if (!receipt.scheduleId) throw new Error('ScheduleCreate receipt has no scheduleId');
    const scheduleId = receipt.scheduleId.toString();
    this.created.set(scheduleId, { expiresAt });
    return { scheduleId, txId, expiresAt };
  }

  async status(scheduleId: string): Promise<ExecState> {
    const hcs = this.receipts.get(scheduleId) ?? NO_HCS;
    const s = await this.o.mirror.getSchedule(scheduleId);
    if (!s) {
      const local = this.created.get(scheduleId);
      // just created; the mirror node lags consensus by a few seconds
      return local ? { s: 'scheduled', hcs, scheduleId, expiresAt: local.expiresAt } : { s: 'failed', reason: 'schedule not found', scheduleId };
    }
    if (s.deleted) return { s: 'rejected', reason: 'schedule deleted (cancelled by admin key)' };

    if (s.executed_timestamp) {
      const txs = await this.o.mirror.getTransactionsAt(s.executed_timestamp);
      const t = txs.find((x) => x.scheduled && x.name === 'CONTRACTCALL')
        ?? txs.find((x) => x.scheduled)
        ?? txs[0];
      if (!t) return { s: 'scheduled', hcs, scheduleId, expiresAt: this.expiry(s) }; // executed but not indexed yet
      if (t.result !== 'SUCCESS') {
        const cr = await this.o.mirror.getContractResultAt(t.consensus_timestamp).catch(() => null);
        const detail = cr?.error_message ? `${t.result}: ${cr.error_message}` : t.result;
        return { s: 'failed', reason: detail, scheduleId, txId: t.transaction_id };
      }
      let usdcOut = this.usdcIn(t.token_transfers ?? []);
      if (usdcOut === '0') usdcOut = await this.usdcFromLogs(s.executed_timestamp);
      return { s: 'executed', hcs, scheduleId, txId: t.transaction_id, usdcOut };
    }

    const expiresAt = this.expiry(s);
    if (this.now().getTime() >= Date.parse(expiresAt)) return { s: 'expired', scheduleId };
    return { s: 'awaiting_signature', hcs, scheduleId, expiresAt };
  }

  private expiry(s: { expiration_time: string | null; consensus_timestamp: string }): string {
    if (s.expiration_time) return mirrorTsToIso(s.expiration_time);
    return new Date(Date.parse(mirrorTsToIso(s.consensus_timestamp)) + DEFAULT_SCHEDULE_EXPIRY_SEC * 1000).toISOString();
  }

  /** Cancel a pending schedule using the operator adminKey (ScheduleDelete). */
  async cancel(scheduleId: string): Promise<{ txId: string }> {
    const tx = new ScheduleDeleteTransaction().setScheduleId(ScheduleId.fromString(scheduleId));
    const { txId } = await this.o.runner.run(tx);
    this.created.delete(scheduleId);
    return { txId };
  }

  /** HTS transfers made inside a contract call only show up as ERC-20 Transfer logs. */
  private async usdcFromLogs(timestamp: string): Promise<string> {
    const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
    const token = TokenId.fromString(this.o.target.usdcTokenId).toSolidityAddress().toLowerCase().replace(/^0x/, '');
    const longZero = AccountId.fromString(this.o.target.treasuryId).toSolidityAddress().toLowerCase().replace(/^0x/, '');
    const resolved = this.o.target.recipientEvm ?? this.resolvedAlias ?? (await this.o.mirror.getEvmAddress(this.o.target.treasuryId));
    if (resolved) this.resolvedAlias = resolved.toLowerCase();
    const alias = (resolved ?? '').toLowerCase().replace(/^0x/, '');
    let sum = 0n;
    for (const l of await this.o.mirror.getLogsAt(timestamp)) {
      if (l.address.toLowerCase().replace(/^0x/, '') !== token || l.topics[0]?.toLowerCase() !== TRANSFER) continue;
      const to = (l.topics[2] ?? '').toLowerCase().slice(-40);
      const rawData = l.data && l.data !== '0x' ? l.data : '0x0';
      if (to === longZero || (alias && to === alias)) sum += BigInt(rawData);
    }
    return sum.toString();
  }

  /** USDC units credited to the treasury by the swap. */
  private usdcIn(tt: { token_id: string; account: string; amount: number | string }[]): string {
    let sum = 0n;
    for (const x of tt) {
      if (x.token_id === this.o.target.usdcTokenId && x.account === this.o.target.treasuryId) sum += BigInt(x.amount);
    }
    return (sum > 0n ? sum : 0n).toString();
  }
}

function truncateUtf8(s: string, maxBytes: number): string {
  let out = s;
  while (Buffer.byteLength(out, 'utf8') > maxBytes) out = out.slice(0, -1);
  return out;
}
