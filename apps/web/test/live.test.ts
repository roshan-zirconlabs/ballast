import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_LIMITS, MockAuditLog, MockPolicyRegistry, MockPriceFeed, MockSwapScheduler, demoDocs, type Decision, type HcsReceipt } from '@ballast/core';
import { DecisionCard, dueLabel } from '../components/DecisionCard';
import { Desk } from '../components/Desk';
import { createLivePorts } from '../lib/live/adapters';
import type { DeskView, ObligationView } from '../lib/view';

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ host: 'localhost:3100' }),
}));

const FAKE_ECDSA_KEY = `0x${'11'.repeat(32)}`;

function fakeLiveEnv(overrides: Record<string, string | undefined> = {}): Record<string, string | undefined> {
  return {
    GEMINI_API_KEY: 'fake-gemini-key',
    XAI_API_KEY: 'fake-xai-key',
    BALLAST_READER_MODEL: 'google:gemini-3.7-flash',
    BALLAST_PLANNER_MODEL: 'google:gemini-3.5-flash',
    BALLAST_CHALLENGER_MODEL: 'xai:grok-4.7',
    HEDERA_OPERATOR_ID: '0.0.1001',
    HEDERA_OPERATOR_KEY: FAKE_ECDSA_KEY,
    HEDERA_TREASURY_ID: '0.0.2002',
    HEDERA_AUDIT_TOPIC_ID: '0.0.3003',
    ...overrides,
  };
}

function sampleObligation(overrides: Partial<ObligationView> = {}): ObligationView {
  return {
    id: 'ob-sh-104',
    token: '0042',
    seed: 123,
    payee: 'Skyline Hosting',
    amountUsd: 120,
    dueDate: '2026-12-08',
    daysLeft: 3,
    status: 'open',
    source: 'invoice inv-sh-104',
    quote: 'Total: 120.00 USDC',
    verdict: 'convert',
    planVerdict: 'convert',
    reasons: [{ label: 'Plan', text: 'Due in 3 days. Convert now.' }],
    provenance: {
      reader: 'google:gemini-3.7-flash',
      planner: 'google:gemini-3.5-flash',
      challenger: 'xai:grok-4.7',
    },
    askQuestion: null,
    recheckBy: null,
    calc: {
      hbarAtOracle: 500,
      hbarToSwap: 100,
      tinybarsIn: '10000000000',
      minUsdcOutUnits: '119400000',
      oracleAgeSec: 120,
      violations: [],
    },
    decision: {
      id: 'dec-1',
      hash: 'a'.repeat(64),
      decidedAt: '2026-12-05T00:00:00Z',
      oracle: 0.24,
      pool: 1.2,
    },
    exec: {
      phase: 'scheduled',
      reason: null,
      decisionHcs: {
        label: 'topic 0.0.3003 · seq 1',
        href: 'https://hashscan.io/testnet/transaction/0.0.1001-1700000000-000000001',
      },
      schedule: {
        label: 'schedule 0.0.7007',
        href: 'https://hashscan.io/testnet/schedule/0.0.7007',
      },
      expiresAt: new Date(Date.now() + 20 * 60_000).toISOString(),
      signedBy: null,
      swapTx: null,
      usdcOut: null,
      resultHcs: null,
    },
    ...overrides,
  };
}

function sampleDeskView(overrides: Partial<DeskView> = {}): DeskView {
  const ob = sampleObligation();
  return {
    mode: 'live',
    today: '2026-12-05',
    network: 'testnet',
    treasuryAccount: { label: '0.0.2002', href: 'https://hashscan.io/testnet/account/0.0.2002' },
    topic: { label: '0.0.3003', href: 'https://hashscan.io/testnet/topic/0.0.3003' },
    market: {
      oracleUsdPerHbar: 0.24,
      poolUsdPerHbar: 1.2,
      vol24hPct: 4,
      oracleAgeSec: 120,
      stale: false,
      treasuryHbar: 10000,
      treasuryUsdc: 0,
    },
    stats: { hbar: 10000, usdAtOracle: 2400, owed14: 120, coverage: 20 },
    minHbarReserve: 1000,
    headline: '1 bill read. One swap waits for your signature.',
    obligations: [ob],
    crew: [
      {
        role: 'reader',
        token: '001',
        name: 'Reader',
        ens: 'reader.ballast.eth',
        ensLink: null,
        job: 'Turns bills and chats into obligations.',
        policy: 'Read only',
        status: 'active',
        lastTx: null,
        colour: '#2b4bff',
        seed: 41,
      },
      {
        role: 'challenger',
        token: '002',
        name: 'Challenger',
        ens: 'challenger.ballast.eth',
        ensLink: null,
        job: 'Attacks every plan.',
        policy: 'Veto, no spend',
        status: 'active',
        lastTx: null,
        colour: '#ff5a36',
        seed: 97,
      },
      {
        role: 'planner',
        token: '003',
        name: 'Planner',
        ens: 'planner.ballast.eth',
        ensLink: null,
        job: 'Picks convert, wait, ask or refuse.',
        policy: '≤ 500 USDC per plan',
        status: 'active',
        lastTx: null,
        colour: '#ffd23f',
        seed: 213,
      },
    ],
    docs: [],
    hasAuditConfirmation: false,
    audit: [],
    errors: { rpc: null, agents: null, ens: null, live: null },
    faults: { staleOracle: false, rpcError: false },
    bench: { state: 'missing' },
    wallet: { projectIdSet: true, treasuryId: '0.0.2002' },
    ensConfigured: false,
    demoSignerEnabled: false,
    updatedAt: '2026-12-05T00:00:00Z',
    ...overrides,
  };
}

describe('createLivePorts', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('builds real adapters from fake env and falls back to MockPolicyRegistry when ENS env is missing', async () => {
    const ports = await createLivePorts(fakeLiveEnv());

    expect(ports.policies).toBeInstanceOf(MockPolicyRegistry);
    expect(ports.ensConfigured).toBe(false);
    expect(ports.topicId).toBe('0.0.3003');
    expect(ports.treasuryId).toBe('0.0.2002');
    expect(ports.llms?.reader.id).toBe('google:gemini-3.7-flash');
    expect(ports.llms?.planner.id).toBe('google:gemini-3.5-flash');
    expect(ports.llms?.challenger.id).toBe('xai:grok-4.7');
    expect(typeof ports.buildScheduleSignBase64).toBe('function');
    const b64 = ports.buildScheduleSignBase64!('0.0.7007');
    expect(b64.length).toBeGreaterThan(20);
    expect(Buffer.from(b64, 'base64').byteLength).toBeGreaterThan(10);
    expect(ports.demoTreasurySign).toBeUndefined();
  });

  it('uses EnsPolicyRegistry when SEPOLIA_RPC_URL and ENS_PARENT_NAME are provided', async () => {
    const ports = await createLivePorts(
      fakeLiveEnv({
        SEPOLIA_RPC_URL: 'https://sepolia.example.invalid',
        ENS_PARENT_NAME: 'ballast.eth',
      }),
    );

    expect(ports.ensConfigured).toBe(true);
    expect(ports.policies).not.toBeInstanceOf(MockPolicyRegistry);
  });

  it('exposes demoTreasurySign only when BALLAST_DEMO_SIGNER=1', async () => {
    const withoutFlag = await createLivePorts(fakeLiveEnv({ HEDERA_TREASURY_KEY: FAKE_ECDSA_KEY }));
    expect(withoutFlag.demoTreasurySign).toBeUndefined();

    const withFlag = await createLivePorts(
      fakeLiveEnv({ BALLAST_DEMO_SIGNER: '1', HEDERA_TREASURY_KEY: FAKE_ECDSA_KEY }),
    );
    expect(typeof withFlag.demoTreasurySign).toBe('function');
  });
});

describe('demoTreasurySignAction guard', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('refuses unless BALLAST_DEMO_SIGNER=1', async () => {
    vi.stubEnv('BALLAST_MODE', 'mock');
    const { demoTreasurySignAction } = await import('../app/actions');
    const resUnset = await demoTreasurySignAction('ob-sh-104');
    expect(resUnset.ok).toBe(false);
    if (!resUnset.ok) expect(resUnset.error).toMatch(/disabled/i);

    vi.stubEnv('BALLAST_DEMO_SIGNER', '0');
    const resZero = await demoTreasurySignAction('ob-sh-104');
    expect(resZero.ok).toBe(false);
  });
});

describe('live engine provenance and attachHcs', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
    vi.doUnmock('@ballast/live-adapters');
  });

  it('records provider:model provenance and links HCS receipt via attachHcs', async () => {
    const attachHcs = vi.fn();
    const scheduler = new MockSwapScheduler();
    const wrappedScheduler = {
      schedule: scheduler.schedule.bind(scheduler),
      status: scheduler.status.bind(scheduler),
      attachHcs,
    };

    vi.stubEnv('BALLAST_MODE', 'live');
    vi.resetModules();
    vi.doMock('@ballast/live-adapters', () => ({
      LIVE_AVAILABLE: true,
      createLivePorts: async () => ({
        reader: {
          read: async () => [
            {
              id: 'ob-live-1',
              payee: 'Skyline Hosting',
              amountUsd: 120,
              currency: 'USDC' as const,
              dueDate: new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10),
              conditions: [],
              status: 'open' as const,
              flags: [],
              evidence: [{ sourceId: demoDocs[0]!.id, quote: 'Skyline Hosting' }],
            },
          ],
        },
        planner: {
          plan: async (o: { id: string }) => ({
            obligationId: o.id,
            verdict: 'convert' as const,
            reasons: ['Due soon.'],
            agent: 'planner' as const,
          }),
        },
        challenger: {
          challenge: async () => ({ veto: false, objections: [] }),
        },
        llms: {
          reader: { id: 'google:gemini-3.7-flash' },
          planner: { id: 'google:gemini-3.5-flash' },
          challenger: { id: 'xai:grok-4.7' },
        },
        priceFeed: new MockPriceFeed(),
        auditLog: new MockAuditLog(),
        scheduler: wrappedScheduler,
        policies: new MockPolicyRegistry(),
        topicId: '0.0.3003',
        treasuryId: '0.0.2002',
        ensConfigured: false,
      }),
    }));

    const engine = await import('../lib/engine');
    const { snapshot } = await import('../lib/snapshot');
    await engine.reset();
    const view = await snapshot();

    expect(view.mode).toBe('live');
    expect(view.ensConfigured).toBe(false);
    expect(view.demoSignerEnabled).toBe(false);
    expect(attachHcs).toHaveBeenCalledTimes(1);
    const [scheduleId, receipt] = attachHcs.mock.calls[0] as [string, HcsReceipt];
    expect(scheduleId).toMatch(/^0\.0\./);
    expect(receipt.sequence).toBeGreaterThan(0);

    expect(view.obligations[0]?.provenance).toEqual({
      reader: 'google:gemini-3.7-flash',
      planner: 'google:gemini-3.5-flash',
      challenger: 'xai:grok-4.7',
    });
  });
});

describe('UI rendering for provenance, ENS fallback, demo signer, and HashScan links', () => {
  it('renders mock provenance in mock mode and provider:model provenance in live mode', () => {
    const mockHtml = renderToStaticMarkup(
      createElement(DecisionCard, {
        o: sampleObligation({ provenance: { reader: 'mock', planner: 'mock', challenger: 'mock' } }),
        mode: 'mock',
        wallet: { s: 'disconnected' },
        sign: { s: 'idle' },
        pending: false,
        canInjectAudit: false,
        demoSignerEnabled: false,
        onInjectAudit: () => undefined,
        onConnect: () => undefined,
        onSign: () => undefined,
        onExpire: () => undefined,
      }),
    );
    expect(mockHtml).toContain('Models: mock');
    expect(mockHtml).not.toContain('Sign with demo treasury key (server)');

    const liveHtml = renderToStaticMarkup(
      createElement(DecisionCard, {
        o: sampleObligation(),
        mode: 'live',
        wallet: { s: 'disconnected' },
        sign: { s: 'idle' },
        pending: false,
        canInjectAudit: false,
        demoSignerEnabled: false,
        onInjectAudit: () => undefined,
        onConnect: () => undefined,
        onSign: () => undefined,
        onExpire: () => undefined,
      }),
    );
    expect(liveHtml).toContain('reader google:gemini-3.7-flash');
    expect(liveHtml).toContain('planner google:gemini-3.5-flash');
    expect(liveHtml).toContain('challenger xai:grok-4.7');
    expect(liveHtml).not.toContain('Sign with demo treasury key (server)');
  });

  it('renders the server demo signer button only when demoSignerEnabled is true', () => {
    const htmlWithFlag = renderToStaticMarkup(
      createElement(DecisionCard, {
        o: sampleObligation(),
        mode: 'live',
        wallet: { s: 'disconnected' },
        sign: { s: 'idle' },
        pending: false,
        canInjectAudit: false,
        demoSignerEnabled: true,
        onInjectAudit: () => undefined,
        onConnect: () => undefined,
        onSign: () => undefined,
        onDemoTreasurySign: () => undefined,
        onExpire: () => undefined,
      }),
    );
    expect(htmlWithFlag).toContain('Connect HashPack to sign');
    expect(htmlWithFlag).toContain('Sign with demo treasury key (server)');
    expect(htmlWithFlag).toContain('class="demo-sign"');
  });

  it('renders all four HashScan links and 6-decimal USDC received after live execution', () => {
    const executedHtml = renderToStaticMarkup(
      createElement(DecisionCard, {
        o: sampleObligation({
          status: 'paid',
          exec: {
            phase: 'executed',
            reason: null,
            decisionHcs: {
              label: 'topic 0.0.3003 · seq 1',
              href: 'https://hashscan.io/testnet/transaction/0.0.1001-1700000000-000000001',
            },
            schedule: {
              label: 'schedule 0.0.7007',
              href: 'https://hashscan.io/testnet/schedule/0.0.7007',
            },
            expiresAt: null,
            signedBy: {
              label: 'signed by 0.0.2002',
              href: 'https://hashscan.io/testnet/transaction/0.0.2002-1700000010-000000001',
            },
            swapTx: {
              label: '0.0.2002-1700000020-000000001',
              href: 'https://hashscan.io/testnet/transaction/0.0.2002-1700000020-000000001',
            },
            usdcOut: '120500123',
            resultHcs: {
              label: 'topic 0.0.3003 · seq 3',
              href: 'https://hashscan.io/testnet/transaction/0.0.1001-1700000030-000000001',
            },
          },
        }),
        mode: 'live',
        wallet: { s: 'connected', account: '0.0.2002', network: 'testnet' },
        sign: { s: 'idle' },
        pending: false,
        canInjectAudit: false,
        demoSignerEnabled: false,
        onInjectAudit: () => undefined,
        onConnect: () => undefined,
        onSign: () => undefined,
        onExpire: () => undefined,
      }),
    );

    expect(executedHtml).toContain('https://hashscan.io/testnet/transaction/0.0.1001-1700000000-000000001');
    expect(executedHtml).toContain('https://hashscan.io/testnet/schedule/0.0.7007');
    expect(executedHtml).toContain('https://hashscan.io/testnet/transaction/0.0.2002-1700000020-000000001');
    expect(executedHtml).toContain('https://hashscan.io/testnet/transaction/0.0.1001-1700000030-000000001');
    expect(executedHtml).toContain('120.500123 USDC received');
  });

  it('shows local ENS fallback notice on crew cards when ensConfigured is false in live mode', () => {
    const deskHtml = renderToStaticMarkup(createElement(Desk, { initial: sampleDeskView({ ensConfigured: false }) }));
    expect(deskHtml).toContain('ENS not configured — policies are local');
    expect(deskHtml).not.toContain('sepolia.app.ens.domains');
  });

  it('shows active HBAR reserve next to treasury balance', () => {
    const deskHtml = renderToStaticMarkup(createElement(Desk, { initial: sampleDeskView({ minHbarReserve: 100 }) }));
    expect(deskHtml).toContain('reserve 100 ℏ');
  });

  it('never renders Invalid Date and shows date unclear when dueDate does not parse', () => {
    expect(dueLabel(sampleObligation({ dueDate: 'due today', daysLeft: null }))).toBe('date unclear');
    expect(dueLabel(sampleObligation({ dueDate: '', daysLeft: 0 }))).toBe('date unclear');
    expect(dueLabel(sampleObligation({ dueDate: '2026-02-30', daysLeft: 3 }))).toBe('date unclear');

    const cardHtml = renderToStaticMarkup(
      createElement(DecisionCard, {
        o: sampleObligation({ dueDate: 'not-a-date', daysLeft: null, verdict: 'wait', recheckBy: 'soon' }),
        mode: 'live',
        wallet: { s: 'disconnected' },
        sign: { s: 'idle' },
        pending: false,
        canInjectAudit: false,
        demoSignerEnabled: false,
        onInjectAudit: () => undefined,
        onConnect: () => undefined,
        onSign: () => undefined,
        onExpire: () => undefined,
      }),
    );
    expect(cardHtml).toContain('date unclear');
    expect(cardHtml).not.toContain('Invalid Date');
  });
});

describe('limits env configuration', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
    vi.doUnmock('@ballast/live-adapters');
  });

  it('parses valid limit env vars and falls back to DEFAULT_LIMITS on unset or garbage values', async () => {
    const { readLimits } = await import('../lib/engine');

    expect(readLimits({})).toEqual(DEFAULT_LIMITS);
    expect(
      readLimits({
        BALLAST_MIN_HBAR_RESERVE: '100',
        BALLAST_MAX_USD_PER_PLAN: '500',
        BALLAST_MAX_ORACLE_AGE_SEC: '1800',
        BALLAST_SLIPPAGE_BPS: '50',
        BALLAST_WAIT_VOL_PCT: '0',
      }),
    ).toEqual({
      minHbarReserve: 100,
      maxUsdPerPlan: 500,
      maxOracleAgeSec: 1800,
      slippageBps: 50,
      waitVolPct: 0,
    });

    expect(
      readLimits({
        BALLAST_MIN_HBAR_RESERVE: '   ',
        BALLAST_MAX_USD_PER_PLAN: 'not-a-number',
        BALLAST_MAX_ORACLE_AGE_SEC: '-5',
        BALLAST_SLIPPAGE_BPS: 'Infinity',
        BALLAST_WAIT_VOL_PCT: 'NaN',
      }),
    ).toEqual(DEFAULT_LIMITS);
  });

  it('allows convert on ~1,046 HBAR treasury when BALLAST_MIN_HBAR_RESERVE=100, and fails reserve_breach with default', async () => {
    const runWithReserve = async (reserveEnv?: string) => {
      vi.unstubAllEnvs();
      vi.stubEnv('BALLAST_MODE', 'live');
      if (reserveEnv !== undefined) vi.stubEnv('BALLAST_MIN_HBAR_RESERVE', reserveEnv);
      vi.resetModules();

      const baseFeed = new MockPriceFeed();
      const lowBalanceFeed = {
        snapshot: async () => ({ ...(await baseFeed.snapshot()), treasuryHbar: 1046 }),
      };
      vi.doMock('@ballast/live-adapters', () => ({
        LIVE_AVAILABLE: true,
        createLivePorts: async () => ({
          reader: {
            read: async () => [
              {
                id: 'ob-testnet-1',
                payee: 'Skyline Hosting',
                amountUsd: 120,
                currency: 'USDC' as const,
                dueDate: new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10),
                conditions: [],
                status: 'open' as const,
                flags: [],
                evidence: [{ sourceId: demoDocs[0]!.id, quote: 'Skyline Hosting' }],
              },
            ],
          },
          planner: {
            plan: async (o: { id: string }) => ({
              obligationId: o.id,
              verdict: 'convert' as const,
              reasons: ['Due soon.'],
              agent: 'planner' as const,
            }),
          },
          challenger: {
            challenge: async () => ({ veto: false, objections: [] }),
          },
          llms: {
            reader: { id: 'google:gemini-3.7-flash' },
            planner: { id: 'google:gemini-3.5-flash' },
            challenger: { id: 'xai:grok-4.7' },
          },
          priceFeed: lowBalanceFeed,
          auditLog: new MockAuditLog(),
          scheduler: new MockSwapScheduler(),
          policies: new MockPolicyRegistry(),
          topicId: '0.0.3003',
          treasuryId: '0.0.2002',
          ensConfigured: false,
        }),
      }));

      const engine = await import('../lib/engine');
      const { snapshot } = await import('../lib/snapshot');
      await engine.reset();
      return snapshot();
    };

    const withDefault = await runWithReserve(undefined);
    expect(withDefault.minHbarReserve).toBe(DEFAULT_LIMITS.minHbarReserve);
    expect(withDefault.obligations[0]?.verdict).toBe('wait');
    expect(withDefault.obligations[0]?.calc?.violations).toContain('reserve_breach');

    const withLowReserve = await runWithReserve('100');
    expect(withLowReserve.minHbarReserve).toBe(100);
    expect(withLowReserve.obligations[0]?.verdict).toBe('convert');
    expect(withLowReserve.obligations[0]?.calc?.violations).toEqual([]);
    expect(['scheduled', 'awaiting_signature']).toContain(withLowReserve.obligations[0]?.exec.phase);
  });
});

describe('readLimits slippage cap', () => {
  it('caps slippage at 1000 bps so swap sizing stays bounded', async () => {
    const { readLimits } = await import('../lib/engine');
    expect(readLimits({ BALLAST_SLIPPAGE_BPS: '10000' }).slippageBps).toBe(1000);
    expect(readLimits({ BALLAST_SLIPPAGE_BPS: '50' }).slippageBps).toBe(50);
  });
});
