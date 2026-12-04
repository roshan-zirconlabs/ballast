/**
 * Ports: the seams between sessions. Each package implements one or more of these;
 * the web app wires them together. Mocks live in ./mocks.ts so every package can
 * develop and test without the others.
 */
import type {
  AgentPolicy, AgentRole, AuditMessage, Challenge, ExecState, HcsReceipt,
  MarketSnapshot, Obligation, Plan, SourceDoc,
} from './types.js';

/** packages/agents */
export interface Reader {
  read(docs: SourceDoc[], today: string): Promise<Obligation[]>;
}
export interface Planner {
  plan(o: Obligation, m: MarketSnapshot, today: string): Promise<Plan>;
}
export interface Challenger {
  challenge(o: Obligation, p: Plan, m: MarketSnapshot, docs: SourceDoc[]): Promise<Challenge>;
}

/** packages/hedera */
export interface PriceFeed {
  snapshot(): Promise<MarketSnapshot>;
}
export interface AuditLog {
  publish(msg: AuditMessage): Promise<HcsReceipt>;
}
export interface SwapRequest {
  decisionId: string;
  tinybarsIn: bigint;
  minUsdcOutUnits: bigint;
  /** unix seconds */
  deadline: number;
  memo: string;
}
export interface SwapScheduler {
  /** Creates a scheduled swap that REQUIRES the treasury (human) key to execute. */
  schedule(req: SwapRequest): Promise<{ scheduleId: string; txId: string; expiresAt: string }>;
  status(scheduleId: string): Promise<ExecState>;
}

/** packages/ens */
export interface PolicyRegistry {
  get(role: AgentRole): Promise<AgentPolicy | null>;
  /** manager-only write; returns tx hash */
  set(policy: AgentPolicy): Promise<string>;
  revoke(role: AgentRole): Promise<string>;
}
