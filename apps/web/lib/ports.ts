import 'server-only';
import {
  demoMarket, MockAuditLog, MockPolicyRegistry, MockSwapScheduler,
  type AuditLog, type Challenger, type MarketSnapshot, type Planner, type PolicyRegistry,
  type PriceFeed, type Reader, type SwapScheduler,
} from '@ballast/core';
import { MockChallenger, MockPlanner, MockReader } from './mock/agents';
import type { Mode } from './view';

export interface LivePorts {
  reader: Reader;
  planner: Planner;
  challenger: Challenger;
  priceFeed: PriceFeed;
  auditLog: AuditLog;
  scheduler: SwapScheduler;
  policies: PolicyRegistry;
  topicId: string | null;
  treasuryId: string | null;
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
    demo: {
      faults,
      sign: (id) => scheduler.sign(id),
      settle: (hbarOut, usdcIn) => { feed.hbar -= hbarOut; feed.usdc += usdcIn; },
    },
  };
}

export const MODE: Mode = process.env.BALLAST_MODE === 'live' ? 'live' : 'mock';
