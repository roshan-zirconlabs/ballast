import { createHash, randomUUID } from 'node:crypto';
import { ASK_OBLIGATION_FLAGS, calculate, DEFAULT_LIMITS } from './calculator.js';
import type { AgentPolicy, Challenge, Decision, Limits, MarketSnapshot, Obligation, Plan, Verdict } from './types.js';

/** Stable JSON: sorted keys, bigint as string. */
export function canonicalJson(v: unknown): string {
  return JSON.stringify(v, (_k, val) => {
    if (typeof val === 'bigint') return val.toString();
    if (val && typeof val === 'object' && !Array.isArray(val)) {
      return Object.fromEntries(Object.entries(val).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
    }
    return val;
  });
}

export function sha256Hex(s: string): string {
  return createHash('sha256').update(s).digest('hex');
}

const HARD_VIOLATIONS = new Set([
  'prompt_injection', 'agent_policy_revoked', 'agent_policy_missing', 'over_agent_policy_limit',
  'over_system_limit', 'over_oracle_spend_limit', 'obligation_duplicate', 'obligation_superseded',
  'obligation_suspicious', 'obligation_cancelled', 'obligation_paid', 'oracle_price_invalid',
  'pool_price_invalid', 'amount_not_positive', 'invalid_slippage',
]);
const ASK_VIOLATIONS = new Set<string>(['condition_unmet', ...ASK_OBLIGATION_FLAGS]);

/**
 * Combine LLM plan + challenge + calculator into the final verdict.
 * Code has the last word: an LLM can only make the outcome MORE cautious.
 */
export function finalVerdict(plan: Plan, challenge: Challenge, calcOk: boolean, violations: string[]): Verdict {
  if (violations.some((v) => HARD_VIOLATIONS.has(v))) return 'refuse';
  if (plan.verdict !== 'convert') return plan.verdict;
  if (challenge.veto || !calcOk) return violations.some((v) => ASK_VIOLATIONS.has(v)) ? 'ask' : 'wait';
  return 'convert';
}

export function decide(args: {
  obligation: Obligation;
  plan: Plan;
  challenge: Challenge;
  market: MarketSnapshot;
  policy: AgentPolicy | null;
  now?: Date;
  limits?: Limits;
}): Decision {
  const now = args.now ?? new Date();
  const calc = calculate(args.obligation, args.market, now, args.limits ?? DEFAULT_LIMITS, args.policy);
  const verdict = finalVerdict(args.plan, args.challenge, calc.ok, calc.violations);
  const body = {
    id: randomUUID(),
    obligationId: args.obligation.id,
    finalVerdict: verdict,
    plan: args.plan,
    challenge: args.challenge,
    calc,
    market: args.market,
    policy: args.policy,
    decidedAt: now.toISOString(),
  };
  return { ...body, hash: sha256Hex(canonicalJson(body)) };
}

export function verifyDecisionHash(d: Decision): boolean {
  const { hash, ...body } = d;
  return sha256Hex(canonicalJson(body)) === hash;
}
