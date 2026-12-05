import 'server-only';
import {
  demoMarket, MockAuditLog, MockPolicyRegistry, MockSwapScheduler,
  type AgentRole, type AuditLog, type AuditMessage, type Challenger, type HcsReceipt,
  type MarketSnapshot, type Planner, type PolicyRegistry, type PriceFeed, type Reader, type SwapScheduler,
} from '@ballast/core';
import { MockChallenger, MockPlanner, MockReader } from './mock/agents';
import type { Mode } from './view';

export interface ModelIdentity {
  readonly id: string;
}

export interface AgentModels {
  reader: ModelIdentity;
  planner: ModelIdentity;
  challenger: ModelIdentity;
}

export interface LiveScheduler extends SwapScheduler {
  attachHcs?(scheduleId: string, receipt: HcsReceipt): void;
  cancel?(scheduleId: string): Promise<{ txId: string }>;
}

export interface LiveGovernanceInfo {
  account: string;
  gate: string;
  owner: string;
  timelockSec: number;
  revokeOpen: boolean;
  setPolicyOpen: boolean;
  rawSetTextBlocked: boolean;
  pending: { txId: string; ensName: string; action: string; active: boolean | null; maxUsd: string | null; releaseAt: string }[];
}

export interface LivePorts {
  reader: Reader;
  planner: Planner;
  challenger: Challenger;
  priceFeed: PriceFeed;
  auditLog: AuditLog;
  scheduler: LiveScheduler;
  policies: PolicyRegistry;
  topicId: string | null;
  treasuryId: string | null;
  /** True when ENS Sepolia registry is configured; false when fallen back to MockPolicyRegistry. */
  ensConfigured: boolean;
  /** Live model identities (provider:model) per role; undefined in mock mode. */
  llms?: AgentModels;
  /** Deterministic HCS-14 UAIDs per agent role. */
  identities?: Partial<Record<AgentRole, string>>;
  /** Optional mirror history reader for HCS topic rehydration on startup. */
  readHistory?: () => Promise<{ msg: AuditMessage; receipt: HcsReceipt }[]>;
  /** Optional keyless Bloxchain governance snapshot reader. */
  readGovernance?: () => Promise<LiveGovernanceInfo | null>;
  /** Builds an unsigned, frozen ScheduleSign tx (base64) for HashPack co-signing. */
  buildScheduleSignBase64?: (scheduleId: string) => string;
  /** Server-side demo treasury signer; present only when BALLAST_DEMO_SIGNER=1. */
  demoTreasurySign?: (scheduleId: string) => Promise<{ account: string; txId: string }>;
}

/** Mock-only hooks used by demo controls. Never present in live mode. */
export interface DemoHooks {
  faults: { staleOracle: boolean; rpcError: boolean };
  /** simulates the treasury key co-signing the schedule */
  sign(scheduleId: string): void;
  /** moves the mock treasury balances after an executed swap */
  settle(hbarOut: number, usdcIn: number): void;
}

export interface Ports extends LivePorts {
  mode: Mode;
  demo: DemoHooks | null;
}

/** Mock price feed: demo market + local treasury balance + injectable faults. */
class DemoPriceFeed implements PriceFeed {
  hbar = demoMarket().treasuryHbar;
  usdc = 0;
  constructor(private faults: DemoHooks['faults']) {}
  async snapshot(): Promise<MarketSnapshot> {
    if (this.faults.rpcError) throw new Error('JSON-RPC relay did not answer (simulated RPC error).');
    const now = new Date();
    const m = demoMarket(now);
    if (this.faults.staleOracle) m.oracleUpdatedAt = new Date(now.getTime() - 2 * 3600_000).toISOString();
    return { ...m, treasuryHbar: this.hbar, treasuryUsdc: this.usdc };
  }
}

export function createMockPorts(): Ports {
  const faults = { staleOracle: false, rpcError: false };
  const feed = new DemoPriceFeed(faults);
  const scheduler = new MockSwapScheduler();
  return {
    mode: 'mock',
    reader: new MockReader(),
    planner: new MockPlanner(),
    challenger: new MockChallenger(),
    priceFeed: feed,
    auditLog: new MockAuditLog(),
    scheduler,
    policies: new MockPolicyRegistry(),
    topicId: null,
    treasuryId: '0.0.4812',
    ensConfigured: false,
    demo: {
      faults,
      sign: (id) => scheduler.sign(id),
      settle: (hbarOut, usdcIn) => { feed.hbar -= hbarOut; feed.usdc += usdcIn; },
    },
  };
}

export function getMode(): Mode {
  return process.env.BALLAST_MODE === 'live' ? 'live' : 'mock';
}
