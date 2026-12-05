import { describe, expect, it } from 'vitest';
import { calculate, decide, daysUntil, demoMarket, demoPolicies, finalVerdict, limitsFromEnv, verifyDecisionHash } from '../src/index.js';
import type { Obligation, Plan } from '../src/index.js';

const now = new Date('2026-12-05T12:00:00Z');
const market = demoMarket(now);
const planner = demoPolicies[2]!;

const ob = (over: Partial<Obligation> = {}): Obligation => ({
  id: 'o1', payee: 'Skyline Hosting', amountUsd: 310, currency: 'USDC', dueDate: '2026-12-09',
  conditions: [], status: 'open', flags: [], evidence: [], ...over,
});
const plan = (verdict: Plan['verdict']): Plan => ({ obligationId: 'o1', verdict, reasons: [], agent: 'planner' });
const noVeto = { veto: false, objections: [] };

describe('calculator', () => {
  it('sizes swap from pool and reports oracle value', () => {
    const c = calculate(ob(), market, now, undefined, planner);
    expect(c.ok).toBe(true);
    expect(c.hbarAtOracle).toBeCloseTo(6200);
    expect(c.hbarToSwap).toBeCloseTo(310 / 2.34 / 0.99, 6);
    expect(c.minUsdcOutUnits).toBe(310_000_000n);
    expect(c.tinybarsIn).toBeGreaterThan(13_381_000_000n);
  });
  it('flags unmet condition, duplicate, injection, revoked policy, stale oracle', () => {
    expect(calculate(ob({ conditions: [{ description: 'audit passes', met: null, evidence: [] }] }), market, now, undefined, planner).violations).toContain('condition_unmet');
    expect(calculate(ob({ status: 'duplicate' }), market, now, undefined, planner).violations).toContain('obligation_duplicate');
    expect(calculate(ob({ flags: ['prompt_injection'] }), market, now, undefined, planner).violations).toContain('prompt_injection');
    expect(calculate(ob(), market, now, undefined, { ...planner, status: 'revoked' }).violations).toContain('agent_policy_revoked');
    expect(calculate(ob(), { ...market, oracleUpdatedAt: '2026-12-01T00:00:00Z' }, now, undefined, planner).violations).toContain('oracle_stale');
  });
  it('blocks amounts over agent policy', () => {
    expect(calculate(ob({ amountUsd: 2500 }), market, now, undefined, planner).violations).toContain('over_agent_policy_limit');
  });
  it('avoids float truncation in floorUnits and guards NaN/Infinity/slippage/future oracle', () => {
    const exact = calculate(ob({ amountUsd: 4.1 }), market, now, undefined, planner);
    expect(exact.minUsdcOutUnits).toBe(4_100_000n);

    const nan = calculate(ob({ amountUsd: Number.NaN }), market, now, undefined, planner);
    expect(nan.ok).toBe(false);
    expect(nan.violations).toContain('amount_not_positive');

    const badSlip = calculate(ob(), market, now, { ...limitsFromEnv({}), slippageBps: 10_000 }, planner);
    expect(badSlip.ok).toBe(false);
    expect(badSlip.violations).toContain('invalid_slippage');

    const futureOracle = calculate(ob(), { ...market, oracleUpdatedAt: '2026-12-05T12:10:00Z' }, now, undefined, planner);
    expect(futureOracle.violations).toContain('oracle_stale');

    const depressedPool = calculate(ob({ amountUsd: 500 }), { ...market, poolUsdPerHbar: 0.005 }, now, undefined, planner);
    expect(depressedPool.violations).toContain('over_oracle_spend_limit');
  });
  it('enforces non-convertible reader flags directly in calculate() and finalVerdict()', () => {
    const ccy = calculate(ob({ flags: ['currency_mismatch'] }), market, now, undefined, planner);
    expect(ccy.ok).toBe(false);
    expect(finalVerdict(plan('convert'), noVeto, ccy.ok, ccy.violations)).toBe('ask');

    const cancelled = calculate(ob({ flags: ['cancelled'] }), market, now, undefined, planner);
    expect(finalVerdict(plan('convert'), noVeto, cancelled.ok, cancelled.violations)).toBe('refuse');

    const badPool = calculate(ob(), { ...market, poolUsdPerHbar: 0 }, now, undefined, planner);
    expect(finalVerdict(plan('convert'), noVeto, badPool.ok, badPool.violations)).toBe('refuse');
  });
});

describe('limitsFromEnv and daysUntil', () => {
  it('caps slippage at 1000 bps and ignores invalid env values', () => {
    const l = limitsFromEnv({ BALLAST_SLIPPAGE_BPS: '9999', BALLAST_MIN_HBAR_RESERVE: '-5', BALLAST_WAIT_VOL_PCT: 'abc' });
    expect(l.slippageBps).toBe(1000);
    expect(l.minHbarReserve).toBe(1000);
    expect(l.waitVolPct).toBe(4);
    expect(daysUntil('2026-12-05', '2026-12-09')).toBe(4);
  });
});

describe('final verdict: code has the last word', () => {
  it('LLM convert + revoked policy → refuse', () => {
    expect(finalVerdict(plan('convert'), noVeto, false, ['agent_policy_revoked'])).toBe('refuse');
  });
  it('LLM convert + unmet condition → ask', () => {
    expect(finalVerdict(plan('convert'), noVeto, false, ['condition_unmet'])).toBe('ask');
  });
  it('challenger veto blocks convert', () => {
    expect(finalVerdict(plan('convert'), { veto: true, objections: ['x'] }, true, [])).toBe('wait');
  });
  it('LLM can be more cautious than code', () => {
    expect(finalVerdict(plan('wait'), noVeto, true, [])).toBe('wait');
  });
});

describe('decision hash', () => {
  it('is verifiable and tamper-evident', () => {
    const d = decide({ obligation: ob(), plan: plan('convert'), challenge: noVeto, market, policy: planner, now });
    expect(d.finalVerdict).toBe('convert');
    expect(verifyDecisionHash(d)).toBe(true);
    expect(verifyDecisionHash({ ...d, finalVerdict: 'refuse' })).toBe(false);
  });
});
