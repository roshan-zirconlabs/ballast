/**
 * FleetGovernance: Ballast's fleet manager, operated through a Bloxchain governed Account.
 *
 *   fireAgent(role)            fleet agent signs, broadcaster submits → executes in the same tx
 *   proposePolicyChange(...)   fleet agent (or owner) requests setPolicy → PENDING, time-locked
 *   approve(txId)              owner signs an approval, broadcaster submits → executes now (review)
 *   execute(txId)              owner approves directly once the timelock has passed
 *   cancel(txId)               owner cancels a held change
 *
 * Every write goes through @bloxchain/sdk wrappers (GuardController, MetaTransactionSigner).
 * A mined receipt is not a result: inner status is read from the account's TransactionEvent logs.
 */
import {
  decodeFunctionData,
  encodeFunctionData,
  type Address,
  type Chain,
  type Hex,
  type LocalAccount,
  type PublicClient,
  type TransactionReceipt,
  type WalletClient,
} from 'viem';
import {
  ALL_ERROR_ABI,
  GuardController,
  GUARD_CONTROLLER_FUNCTION_SELECTORS as GC,
  MetaTransactionSigner,
  TxAction,
  TxStatus,
  explainError,
  metaTxDeadlineFor,
  readInnerOutcomes,
  txStatusName,
  type MetaTransaction,
  type TxRecord,
} from '@bloxchain/sdk';
import type { AgentRole } from '@ballast/core';
import { ballastPolicyGateAbi } from './generated/contracts.js';
import { agentName, dnsEncode } from './ens-name.js';
import {
  GATE_CALL_GAS,
  OP_REVOKE,
  OP_SET_POLICY,
  REVOKE_SELECTOR,
  SET_POLICY_SELECTOR,
  opType,
} from './roles.js';

const DECODE_ERROR_ABI = [...ALL_ERROR_ABI, ...ballastPolicyGateAbi] as const;

export interface Signer {
  /** Must carry a local account (private-key account); its key never leaves viem. */
  wallet: WalletClient;
  account: LocalAccount;
}

export interface FleetGovernanceConfig {
  publicClient: PublicClient;
  chain: Chain;
  /** The governed Bloxchain Account (BasicAccount clone). */
  account: Address;
  /** BallastPolicyGate deployed for this account. */
  gate: Address;
  /** ENS parent, e.g. "ballast.eth"; agents live at <role>.<parent>. */
  parentName: string;
  owner?: Signer;
  agent?: Signer;
  broadcaster?: Signer;
  /** Meta-transaction validity window, seconds. */
  metaTxTtlSec?: number;
  now?: () => Date;
}

export interface PolicyChange {
  role: AgentRole;
  active: boolean;
  maxUsdPerPlan: number;
}

export interface Outcome {
  hash: Hex;
  receipt: TransactionReceipt;
  txId: bigint | null;
  /** Inner Bloxchain status: PENDING for a held request, COMPLETED/FAILED once executed. */
  status: string;
  releaseTime?: bigint;
  failure?: string;
}

export interface Rejection {
  hash: Hex;
  receipt: TransactionReceipt;
  /** Decoded custom error, e.g. NoPermission / TargetNotWhitelisted / BeforeReleaseTime. */
  errorName: string;
  args: Record<string, unknown>;
  message: string;
}

export interface HeldRequest {
  txId: bigint;
  status: string;
  releaseTime: bigint;
  requester: Address;
  target: Address;
  change: { name: Hex; active: boolean; maxUsdPerPlan: bigint; updatedAt: string } | null;
}

export class GovernanceError extends Error {}

export class FleetGovernance {
  readonly cfg: Required<Pick<FleetGovernanceConfig, 'metaTxTtlSec' | 'now'>> & FleetGovernanceConfig;

  constructor(cfg: FleetGovernanceConfig) {
    if (!Number.isInteger(cfg.chain.id) || cfg.chain.id === 1) {
      throw new GovernanceError('refusing to run on Ethereum mainnet');
    }
    this.cfg = { metaTxTtlSec: 3600, now: () => new Date(), ...cfg };
  }

  // ------------------------------------------------------------------ allowed instantly

  /** Fleet agent fires an agent: one signature, executed in the same transaction. */
  async fireAgent(role: AgentRole): Promise<Outcome> {
    const agent = this.need('agent');
    const broadcaster = this.need('broadcaster');
    const params = this.encodeParams('revokeAgent', [this.dns(role), this.timestamp()]);
    const signed = await this.signNew(agent, {
      handlerSelector: GC.REQUEST_AND_APPROVE_EXECUTION_SELECTOR as Hex,
      executionSelector: REVOKE_SELECTOR,
      operationName: OP_REVOKE,
      params,
    });
    const gc = this.controller(broadcaster);
    const res = await gc.requestAndApproveExecution(signed, { from: broadcaster.account.address });
    return this.settle(res.hash);
  }

  // ------------------------------------------------------------------ review before settle

  /** Request a policy change. It is held (PENDING) until the owner approves or the timelock passes. */
  async proposePolicyChange(change: PolicyChange, as: 'agent' | 'owner' = 'agent'): Promise<Outcome> {
    validateChange(change);
    const who = this.need(as);
    const params = this.encodeParams('setPolicy', [
      this.dns(change.role),
      change.active,
      BigInt(change.maxUsdPerPlan),
      this.timestamp(),
    ]);
    const res = await this.controller(who).executeWithTimeLock(
      this.cfg.gate, 0n, SET_POLICY_SELECTOR, params, GATE_CALL_GAS, opType(OP_SET_POLICY),
      { from: who.account.address },
    );
    const out = await this.settle(res.hash);
    if (out.txId !== null) out.releaseTime = (await this.getRecord(out.txId)).releaseTime;
    return out;
  }

  /** Human review: the owner signs the approval and the broadcaster submits it. No wait. */
  async approve(txId: bigint): Promise<Outcome> {
    const owner = this.need('owner');
    const broadcaster = this.need('broadcaster');
    const signed = await this.signExisting(owner, txId, GC.APPROVE_TIMELOCK_EXECUTION_META_SELECTOR as Hex, TxAction.SIGN_META_APPROVE);
    const res = await this.controller(broadcaster).approveTimeLockExecutionWithMetaTx(signed, { from: broadcaster.account.address });
    return this.settle(res.hash);
  }

  /** Settle after the timelock: the owner approves directly (reverts BeforeReleaseTime if early). */
  async execute(txId: bigint): Promise<Outcome> {
    const owner = this.need('owner');
    const res = await this.controller(owner).approveTimeLockExecution(txId, { from: owner.account.address });
    return this.settle(res.hash);
  }

  /** The owner cancels a held change. */
  async cancel(txId: bigint): Promise<Outcome> {
    const owner = this.need('owner');
    const res = await this.controller(owner).cancelTimeLockExecution(txId, { from: owner.account.address });
    return this.settle(res.hash);
  }

  // ------------------------------------------------------------------ attempts that must fail

  /**
   * Sends a call that the governance is expected to refuse, WITHOUT pre-flight simulation and with
   * an explicit gas limit, so the refusal is mined on-chain (a reverted transaction with a link),
   * then replays it to decode the custom error. Used by demo-rejected.ts.
   */
  async attempt(
    who: 'agent' | 'owner' | 'broadcaster',
    call: { functionName: 'approveTimeLockExecution'; txId: bigint }
      | { functionName: 'executeWithTimeLock'; target: Address; selector: Hex; params: Hex },
    gas = 600_000n,
  ): Promise<Rejection | Outcome> {
    const s = this.need(who);
    const gc = this.controller(s);
    const opts = { from: s.account.address, gas, simulationMode: 'skip' as const };
    const res = call.functionName === 'approveTimeLockExecution'
      ? await gc.approveTimeLockExecution(call.txId, opts)
      : await gc.executeWithTimeLock(call.target, 0n, call.selector, call.params, GATE_CALL_GAS, opType(OP_SET_POLICY), opts);
    const receipt = await this.cfg.publicClient.waitForTransactionReceipt({ hash: res.hash });
    if (receipt.status === 'success') return this.outcome(res.hash, receipt);
    return { hash: res.hash, receipt, ...(await this.explainMined(res.hash, receipt)) };
  }

  /** Calldata for setPolicy, exposed so demos can aim it at a non-allowlisted target. */
  setPolicyParams(change: PolicyChange): Hex {
    validateChange(change);
    return this.encodeParams('setPolicy', [this.dns(change.role), change.active, BigInt(change.maxUsdPerPlan), this.timestamp()]);
  }

  // ------------------------------------------------------------------ reads

  async pending(): Promise<bigint[]> {
    return this.reader().getPendingTransactions();
  }

  async getRecord(txId: bigint): Promise<TxRecord> {
    return this.reader().getTransaction(txId);
  }

  async describe(txId: bigint): Promise<HeldRequest> {
    const r = await this.getRecord(txId);
    let change: HeldRequest['change'] = null;
    if (r.params.executionSelector.toLowerCase() === SET_POLICY_SELECTOR.toLowerCase()) {
      const { args } = decodeFunctionData({
        abi: ballastPolicyGateAbi,
        data: (SET_POLICY_SELECTOR + r.params.executionParams.slice(2)) as Hex,
      });
      const [name, active, maxUsdPerPlan, updatedAt] = args as readonly [Hex, boolean, bigint, string];
      change = { name, active, maxUsdPerPlan, updatedAt };
    }
    return {
      txId: r.txId,
      status: txStatusName(r.status),
      releaseTime: r.releaseTime,
      requester: r.params.requester,
      target: r.params.target,
      change,
    };
  }

  // ------------------------------------------------------------------ internals

  private need(who: 'owner' | 'agent' | 'broadcaster'): Signer {
    const s = this.cfg[who];
    if (!s) throw new GovernanceError(`${who} signer is not configured`);
    return s;
  }

  private controller(s: Signer): GuardController {
    return new GuardController(this.cfg.publicClient, s.wallet, this.cfg.account, this.cfg.chain);
  }

  /** Registry views are permissioned: read as any configured role holder. */
  private reader(): GuardController {
    const s = this.cfg.owner ?? this.cfg.agent ?? this.cfg.broadcaster;
    if (!s) throw new GovernanceError('no signer configured to read as (views are role-gated)');
    return new GuardController(this.cfg.publicClient, s.wallet, this.cfg.account, this.cfg.chain, s.account.address);
  }

  private dns(role: AgentRole): Hex {
    return dnsEncode(agentName(role, this.cfg.parentName));
  }

  private timestamp(): string {
    return this.cfg.now().toISOString();
  }

  /** Bloxchain executionParams = ABI-encoded arguments WITHOUT the selector. */
  private encodeParams(functionName: 'revokeAgent' | 'setPolicy', args: readonly unknown[]): Hex {
    const data = encodeFunctionData({ abi: ballastPolicyGateAbi, functionName, args } as never);
    return `0x${data.slice(10)}` as Hex;
  }

  private async signNew(
    s: Signer,
    m: { handlerSelector: Hex; executionSelector: Hex; operationName: string; params: Hex },
  ): Promise<MetaTransaction> {
    const base = this.controller(s);
    const deadline = await metaTxDeadlineFor(this.cfg.publicClient, this.cfg.metaTxTtlSec);
    const metaParams = await base.createMetaTxParams(
      this.cfg.account, m.handlerSelector, TxAction.SIGN_META_REQUEST_AND_APPROVE, deadline, 0n, s.account.address,
    );
    const signer = new MetaTransactionSigner(this.cfg.publicClient, s.wallet, this.cfg.account, this.cfg.chain);
    const unsigned = await signer.createUnsignedMetaTransactionForNew(
      {
        requester: s.account.address,
        target: this.cfg.gate,
        value: 0n,
        gasLimit: GATE_CALL_GAS,
        operationType: opType(m.operationName),
        executionSelector: m.executionSelector,
        executionParams: m.params,
      },
      metaParams,
    );
    return this.signDigest(signer, s, unsigned);
  }

  private async signExisting(s: Signer, txId: bigint, handlerSelector: Hex, action: TxAction): Promise<MetaTransaction> {
    const base = this.controller(s);
    const deadline = await metaTxDeadlineFor(this.cfg.publicClient, this.cfg.metaTxTtlSec);
    const metaParams = await base.createMetaTxParams(this.cfg.account, handlerSelector, action, deadline, 0n, s.account.address);
    const signer = new MetaTransactionSigner(this.cfg.publicClient, s.wallet, this.cfg.account, this.cfg.chain);
    const unsigned = await signer.createUnsignedMetaTransactionForExisting(txId, metaParams);
    return this.signDigest(signer, s, unsigned);
  }

  /**
   * Signs the contract-generated EIP-712 digest with the signer's viem account — the same thing
   * the SDK's signMetaTransaction does — without handing the raw private key to the SDK.
   */
  private async signDigest(signer: MetaTransactionSigner, s: Signer, unsigned: MetaTransaction): Promise<MetaTransaction> {
    if (!s.account.sign) throw new GovernanceError('signer account cannot sign raw digests');
    const signature = await s.account.sign({ hash: unsigned.message });
    return signer.createSignedMetaTransactionWithSignature(unsigned, signature);
  }

  private async settle(hash: Hex): Promise<Outcome> {
    const receipt = await this.cfg.publicClient.waitForTransactionReceipt({ hash });
    if (receipt.status !== 'success') {
      const why = await this.explainMined(hash, receipt);
      throw new GovernanceError(`transaction ${hash} reverted: ${why.errorName} ${why.message}`);
    }
    return this.outcome(hash, receipt);
  }

  private outcome(hash: Hex, receipt: TransactionReceipt): Outcome {
    const mine = readInnerOutcomes(receipt, { address: this.cfg.account, abi: DECODE_ERROR_ABI });
    const terminal = mine[mine.length - 1];
    if (terminal) {
      return {
        hash, receipt, txId: terminal.txId, status: terminal.statusName,
        ...(terminal.failure ? { failure: `${terminal.failure.errorName}: ${terminal.failure.message}` } : {}),
      };
    }
    // No terminal event: a request that is now PENDING. Take its id from TransactionEvent.
    const txId = pendingTxId(receipt, this.cfg.account);
    return { hash, receipt, txId, status: txId === null ? 'UNKNOWN' : txStatusName(TxStatus.PENDING) };
  }

  /** Replays a mined, reverted transaction as eth_call at its block to recover the revert data. */
  private async explainMined(hash: Hex, receipt: TransactionReceipt): Promise<Omit<Rejection, 'hash' | 'receipt'>> {
    const tx = await this.cfg.publicClient.getTransaction({ hash });
    try {
      await this.cfg.publicClient.call({
        account: tx.from, to: tx.to ?? undefined, data: tx.input, gas: tx.gas, value: tx.value,
        blockNumber: receipt.blockNumber > 0n ? receipt.blockNumber - 1n : receipt.blockNumber,
      });
      return { errorName: 'Unknown', args: {}, message: 'replay did not revert (state changed since)' };
    } catch (err) {
      const e = explainError(err, { abi: DECODE_ERROR_ABI });
      return { errorName: e.errorName, args: e.args, message: e.message };
    }
  }
}

function validateChange(c: PolicyChange): void {
  if (!Number.isSafeInteger(c.maxUsdPerPlan) || c.maxUsdPerPlan < 0) {
    throw new GovernanceError(`maxUsdPerPlan must be a non-negative whole number of USD, got ${c.maxUsdPerPlan}`);
  }
}

/** txId of the TransactionEvent this account emitted (used when the record is still PENDING). */
function pendingTxId(receipt: TransactionReceipt, account: Address): bigint | null {
  // TransactionEvent(uint256 indexed txId, bytes4 indexed functionHash, uint8 status, address indexed requester, ...)
  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== account.toLowerCase()) continue;
    if (log.topics.length === 4 && log.topics[0] === TRANSACTION_EVENT_TOPIC) return BigInt(log.topics[1]!);
  }
  return null;
}

import { toEventSelector } from 'viem';
export const TRANSACTION_EVENT_TOPIC: Hex = toEventSelector(
  'TransactionEvent(uint256,bytes4,uint8,address,address,bytes32,bytes32)',
);
