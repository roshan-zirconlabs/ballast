/**
 * Shared domain contract for every Ballast package.
 * Changing a type here is a cross-session change: coordinate before editing.
 */

export type Verdict = 'convert' | 'wait' | 'ask' | 'refuse';
export type AgentRole = 'reader' | 'challenger' | 'planner';

/** A raw input the Reader sees: an invoice, a chat message, an email, a confirmation. */
export interface SourceDoc {
  id: string;
  kind: 'invoice' | 'chat' | 'email' | 'confirmation';
  from: string;
  receivedAt: string; // ISO timestamp
  text: string;
}

/** A verbatim quote that backs a claim. `quote` MUST be a substring of the source text. */
export interface Evidence {
  sourceId: string;
  quote: string;
}

export interface Condition {
  description: string;
  /** null = not yet known */
  met: boolean | null;
  evidence: Evidence[];
}

export type ObligationStatus = 'open' | 'duplicate' | 'superseded' | 'suspicious' | 'paid';

/** Reader output: what the team really owes. */
export interface Obligation {
  id: string;
  payee: string;
  amountUsd: number;
  currency: 'USDC';
  dueDate: string; // YYYY-MM-DD
  conditions: Condition[];
  status: ObligationStatus;
  duplicateOf?: string;
  supersedes?: string;
  /** e.g. 'prompt_injection', 'unknown_payee', 'amount_mismatch' */
  flags: string[];
  evidence: Evidence[];
}

export interface MarketSnapshot {
  /** Chainlink HBAR/USD — used for DECISIONS */
  oracleUsdPerHbar: number;
  oracleUpdatedAt: string;
  /** SaucerSwap testnet pool quote — used only to SIZE the swap (testnet pool is mispriced) */
  poolUsdPerHbar: number;
  /** 24h realised volatility of HBAR/USD, percent */
  vol24hPct: number;
  treasuryHbar: number;
  treasuryUsdc: number;
  asOf: string;
}

/** Planner output (LLM). Contains NO arithmetic the system relies on. */
export interface Plan {
  obligationId: string;
  verdict: Verdict;
  reasons: string[];
  /** Required when verdict = 'ask': the question for the human */
  askQuestion?: string;
  /** Required when verdict = 'wait': ISO date to re-check */
  recheckBy?: string;
  agent: AgentRole;
}

/** Challenger output (LLM). veto=true forces the final verdict away from 'convert'. */
export interface Challenge {
  veto: boolean;
  objections: string[];
}

/** Agent policy as published on ENS and enforced by the executor. */
export interface AgentPolicy {
  ens: string; // e.g. planner.ballast.eth
  role: AgentRole;
  status: 'active' | 'revoked';
  /** max USD a single plan from this agent may move; 0 = cannot spend */
  maxUsdPerPlan: number;
  updatedAt: string;
}

export interface Limits {
  maxUsdPerPlan: number;
  /** never convert below this HBAR balance */
  minHbarReserve: number;
  /** oracle older than this is stale → refuse */
  maxOracleAgeSec: number;
  /** slippage applied to pool quote for minimum out, basis points */
  slippageBps: number;
  /** above this 24h vol, prefer 'wait' when due date allows */
  waitVolPct: number;
}

/** Calculator output (code). All numbers the executor uses come from here. */
export interface CalcResult {
  amountUsd: number;
  /** HBAR value of the obligation at oracle price (reported, decision basis) */
  hbarAtOracle: number;
  /** HBAR actually sent into the swap, sized from the pool quote */
  hbarToSwap: number;
  /** minimum USDC out after slippage, in token units (6 decimals) */
  minUsdcOutUnits: bigint;
  /** tinybars to send (1 HBAR = 1e8 tinybars) */
  tinybarsIn: bigint;
  oracleAgeSec: number;
  violations: string[];
  ok: boolean;
}

export interface Decision {
  id: string;
  obligationId: string;
  finalVerdict: Verdict;
  plan: Plan;
  challenge: Challenge;
  calc: CalcResult | null;
  market: MarketSnapshot;
  policy: AgentPolicy | null;
  decidedAt: string;
  /** sha256 of canonical JSON of the decision without `hash` */
  hash: string;
}

/** Lifecycle of an execution — the UI renders exactly these states. */
export type ExecState =
  | { s: 'none'; reason: string }
  | { s: 'logged'; hcs: HcsReceipt }
  | { s: 'scheduled'; hcs: HcsReceipt; scheduleId: string; expiresAt: string }
  | { s: 'awaiting_signature'; hcs: HcsReceipt; scheduleId: string; expiresAt: string }
  | { s: 'executed'; hcs: HcsReceipt; scheduleId: string; txId: string; usdcOut: string; resultHcs?: HcsReceipt }
  | { s: 'failed'; reason: string; scheduleId?: string; txId?: string }
  | { s: 'expired'; scheduleId: string }
  | { s: 'rejected'; reason: string };

export interface HcsReceipt {
  topicId: string;
  sequence: number;
  consensusAt: string;
  txId: string;
}

export type AuditMessage =
  | { type: 'decision'; decisionId: string; hash: string; verdict: Verdict; obligationId: string }
  | { type: 'scheduled'; decisionId: string; scheduleId: string }
  | { type: 'result'; decisionId: string; scheduleId: string; txId: string; status: 'executed' | 'failed' | 'expired' }
  | { type: 'policy'; ens: string; status: AgentPolicy['status'] }
  | { type: 'identity'; role: AgentRole; uaid: string; ens?: string };
