import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MockAuditLog,
  MockPolicyRegistry,
  MockPriceFeed,
  MockSwapScheduler,
  demoDocs,
} from '@ballast/core';

vi.mock('server-only', () => ({}));

async function setupEngineWithFeed(options: {
  initialHbar?: number;
  initialUsdc?: number;
  onSnapshot?: (callCount: number) => void;
}) {
  let treasuryHbar = options.initialHbar ?? 10_000;
  let treasuryUsdc = options.initialUsdc ?? 0;
  let snapshotCalls = 0;

  const baseFeed = new MockPriceFeed();
  const scheduler = new MockSwapScheduler();
  const readSpy = vi.fn(async () => [
    {
      id: 'ob-refresh-1',
      payee: 'Skyline Hosting',
      amountUsd: 120,
      currency: 'USDC' as const,
      dueDate: new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10),
      conditions: [],
      status: 'open' as const,
      flags: [],
      evidence: [{ sourceId: demoDocs[0]!.id, quote: 'Skyline Hosting' }],
    },
  ]);
  const planSpy = vi.fn(async (o: { id: string }) => ({
    obligationId: o.id,
    verdict: 'convert' as const,
    reasons: ['Due soon.'],
    agent: 'planner' as const,
  }));

  vi.stubEnv('BALLAST_MODE', 'live');
  vi.resetModules();
  vi.doMock('@ballast/live-adapters', () => ({
    LIVE_AVAILABLE: true,
    createLivePorts: async () => ({
      reader: { read: readSpy },
      planner: { plan: planSpy },
      challenger: { challenge: async () => ({ veto: false, objections: [] }) },
      llms: {
        reader: { id: 'google:gemini-3.7-flash' },
        planner: { id: 'google:gemini-3.5-flash' },
        challenger: { id: 'xai:grok-4.7' },
      },
      priceFeed: {
        snapshot: async () => {
          snapshotCalls += 1;
          options.onSnapshot?.(snapshotCalls);
          const base = await baseFeed.snapshot();
          return { ...base, treasuryHbar, treasuryUsdc };
        },
      },
      auditLog: new MockAuditLog(),
      scheduler,
      policies: new MockPolicyRegistry(),
      topicId: '0.0.3003',
      treasuryId: '0.0.2002',
      ensConfigured: false,
    }),
  }));

  const engine = await import('../lib/engine');
  await engine.reset();

  return {
    engine,
    scheduler,
    readSpy,
    planSpy,
    setBalances: (hbar: number, usdc: number) => {
      treasuryHbar = hbar;
      treasuryUsdc = usdc;
    },
    getSnapshotCalls: () => snapshotCalls,
  };
}

describe('refresh treasury balance after swap execution', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
    vi.doUnmock('@ballast/live-adapters');
  });

  it('re-reads market snapshot when a scheduled swap transitions to executed without re-running decisions', async () => {
    vi.stubEnv('BALLAST_MIN_HBAR_RESERVE', '100');
    const ctx = await setupEngineWithFeed({ initialHbar: 1_046, initialUsdc: 0 });

    const before = await ctx.engine.readStore();
    expect(before.market?.treasuryHbar).toBe(1_046);
    expect(before.market?.treasuryUsdc).toBe(0);

    const execBefore = before.execs.get('ob-refresh-1');
    expect(execBefore).toBeDefined();
    expect(['scheduled', 'awaiting_signature']).toContain(execBefore?.state.s);
    if (execBefore?.state.s !== 'scheduled' && execBefore?.state.s !== 'awaiting_signature') {
      throw new Error('Expected scheduled swap');
    }

    const callsAfterRun = ctx.getSnapshotCalls();
    const readCallsAfterRun = ctx.readSpy.mock.calls.length;
    const planCallsAfterRun = ctx.planSpy.mock.calls.length;

    ctx.scheduler.sign(execBefore.state.scheduleId);
    ctx.setBalances(920, 120);

    const signRes = await ctx.engine.recordSignature(
      'ob-refresh-1',
      '0.0.2002',
      '0.0.2002@1700000000.000000000',
    );
    expect(signRes).toEqual({ ok: true });

    const after = await ctx.engine.readStore();
    expect(after.execs.get('ob-refresh-1')?.state.s).toBe('executed');
    expect(after.market?.treasuryHbar).toBe(920);
    expect(after.market?.treasuryUsdc).toBe(120);
    expect(ctx.getSnapshotCalls()).toBe(callsAfterRun + 1);
    expect(ctx.readSpy.mock.calls.length).toBe(readCallsAfterRun);
    expect(ctx.planSpy.mock.calls.length).toBe(planCallsAfterRun);
  });

  it('keeps the previous market and executed state if priceFeed.snapshot() throws on refresh', async () => {
    let throwOnRefresh = false;
    const ctx = await setupEngineWithFeed({
      initialHbar: 10_000,
      initialUsdc: 50,
      onSnapshot: () => {
        if (throwOnRefresh) throw new Error('Simulated RPC failure on post-swap snapshot');
      },
    });

    const before = await ctx.engine.readStore();
    const marketBefore = before.market;
    expect(marketBefore?.treasuryHbar).toBe(10_000);
    expect(marketBefore?.treasuryUsdc).toBe(50);

    const execBefore = before.execs.get('ob-refresh-1');
    expect(execBefore).toBeDefined();
    if (execBefore?.state.s !== 'scheduled' && execBefore?.state.s !== 'awaiting_signature') {
      throw new Error('Expected scheduled swap');
    }

    ctx.scheduler.sign(execBefore.state.scheduleId);
    throwOnRefresh = true;

    const signRes = await ctx.engine.recordSignature(
      'ob-refresh-1',
      '0.0.2002',
      '0.0.2002@1700000000.000000000',
    );
    expect(signRes).toEqual({ ok: true });

    const after = await ctx.engine.readStore();
    expect(after.execs.get('ob-refresh-1')?.state.s).toBe('executed');
    expect(after.market).toEqual(marketBefore);
  });
});
