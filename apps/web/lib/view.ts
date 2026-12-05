/**
 * Client-safe view model. Everything here is plain JSON: no bigint, no Date, no class
 * instances. The server builds a DeskView (lib/engine.ts → snapshot) and the client only
 * ever renders it. Keep this file free of server imports.
 */
import type { AgentRole, SourceDoc, Verdict } from '@ballast/core';

export type Mode = 'mock' | 'live';

export interface LinkRef {
  label: string;
  /** null when the item is not on a real chain (mock mode) */
  href: string | null;
}

export type ExecPhase =
  | 'none' // no decision could be made (e.g. RPC down)
  | 'logged' // decision hash on HCS, nothing scheduled (wait/ask/refuse)
  | 'scheduled'
  | 'awaiting_signature'
  | 'executed'
  | 'failed'
  | 'expired'
  | 'rejected';

export interface ExecView {
  phase: ExecPhase;
  reason: string | null;
  decisionHcs: LinkRef | null;
  schedule: LinkRef | null;
  expiresAt: string | null;
  /** set once the human's ScheduleSign tx was submitted (live) or the demo key signed (mock) */
  signedBy: LinkRef | null;
  swapTx: LinkRef | null;
  usdcOut: string | null;
  resultHcs: LinkRef | null;
}

export interface ReasonLine {
  label: 'Evidence' | 'Plan' | 'Challenger' | 'Code' | 'Final';
  text: string;
}

export interface ProvenanceView {
  reader: string;
  planner: string;
  challenger: string;
}

export interface ObligationView {
  id: string;
  token: string; // "0042"
  seed: number;
  payee: string;
  amountUsd: number;
  dueDate: string;
  daysLeft: number | null;
  status: string;
  source: string;
  quote: string | null;
  verdict: Verdict | null;
  planVerdict: Verdict | null;
  reasons: ReasonLine[];
  provenance: ProvenanceView | null;
  askQuestion: string | null;
  recheckBy: string | null;
  calc: {
    hbarAtOracle: number;
    hbarToSwap: number;
    tinybarsIn: string;
    minUsdcOutUnits: string;
    oracleAgeSec: number;
    violations: string[];
  } | null;
  evidence?: { sourceId: string; quote: string }[];
  conditions?: { description: string; met: boolean | null }[];
  flags?: string[];
  decision: { id: string; hash: string; decidedAt: string; oracle: number; pool: number; canonicalJson?: string } | null;
  exec: ExecView;
}

export interface CrewView {
  role: AgentRole;
  token: string;
  name: string;
  ens: string;
  ensLink: string | null;
  uaid?: string | null;
  job: string;
  policy: string;
  status: 'active' | 'revoked' | 'unknown';
  lastTx: LinkRef | null;
  colour: string;
  seed: number;
}

export interface AuditView {
  seq: number;
  kind: string;
  text: string;
  at: string;
  link: LinkRef;
}

export interface BenchRow { label: string; total: number; ballast: number; baseline: number }
export type BenchView =
  | { state: 'missing' }
  | { state: 'invalid'; reason: string }
  | {
      state: 'ok';
      total: number;
      ballast: number;
      baseline: number;
      rows: BenchRow[];
      misses: string[];
      model: string | null;
      ranAt: string | null;
      unsafe?: { ballast: number; baseline: number };
    };

export interface GovernanceView {
  account: LinkRef;
  gate: LinkRef;
  owner: string;
  timelockHours: number;
  revokeOpen: boolean;
  setPolicyOpen: boolean;
  rawSetTextBlocked: boolean;
  pending: { txId: string; ensName: string; action: string; active: boolean | null; maxUsd: string | null; releaseAt: string }[];
}

export interface DeskView {
  mode: Mode;
  today: string;
  network: 'testnet';
  treasuryAccount: LinkRef;
  topic: LinkRef | null;
  market: {
    oracleUsdPerHbar: number;
    poolUsdPerHbar: number;
    vol24hPct: number;
    oracleAgeSec: number;
    stale: boolean;
    treasuryHbar: number;
    treasuryUsdc: number;
  } | null;
  stats: { hbar: number | null; usdAtOracle: number | null; owed14: number; coverage: number | null };
  minHbarReserve: number;
  headline: string;
  obligations: ObligationView[];
  crew: CrewView[];
  docs: (Pick<SourceDoc, 'id' | 'kind' | 'from' | 'receivedAt'> & { text?: string })[];
  hasAuditConfirmation: boolean;
  audit: AuditView[];
  errors: { rpc: string | null; agents: string | null; ens: string | null; live: string | null; governance?: string | null };
  faults: { staleOracle: boolean; rpcError: boolean };
  bench: BenchView;
  governance?: GovernanceView | null;
  wallet: { projectIdSet: boolean; treasuryId: string | null };
  ensConfigured: boolean;
  demoSignerEnabled: boolean;
  updatedAt: string;
}
