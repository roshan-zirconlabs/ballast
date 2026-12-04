import { describe, expect, it } from 'vitest';
import { calculate, decide, demoMarket, demoPolicies, finalVerdict, verifyDecisionHash } from '../src/index.js';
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
