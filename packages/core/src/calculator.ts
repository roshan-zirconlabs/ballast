import type { AgentPolicy, CalcResult, Limits, MarketSnapshot, Obligation } from './types.js';

export const DEFAULT_LIMITS: Limits = {
  maxUsdPerPlan: 2000,
  minHbarReserve: 1000,
  maxOracleAgeSec: 3600,
  slippageBps: 100,
  waitVolPct: 4,
};

function envLimit(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

/**
 * Limits from env (BALLAST_MIN_HBAR_RESERVE, BALLAST_MAX_USD_PER_PLAN, BALLAST_MAX_ORACLE_AGE_SEC,
 * BALLAST_SLIPPAGE_BPS, BALLAST_WAIT_VOL_PCT). One source for the planner's facts and for decide(),
 * so the AI and the code never reason about different limits. Invalid values fall back to defaults;
 * slippage is capped at 1000 bps because sizing divides by (1 - slippage).
 */
export function limitsFromEnv(env: Record<string, string | undefined> = process.env): Limits {
  return {
    minHbarReserve: envLimit(env.BALLAST_MIN_HBAR_RESERVE, DEFAULT_LIMITS.minHbarReserve),
    maxUsdPerPlan: envLimit(env.BALLAST_MAX_USD_PER_PLAN, DEFAULT_LIMITS.maxUsdPerPlan),
    maxOracleAgeSec: envLimit(env.BALLAST_MAX_ORACLE_AGE_SEC, DEFAULT_LIMITS.maxOracleAgeSec),
    slippageBps: Math.min(envLimit(env.BALLAST_SLIPPAGE_BPS, DEFAULT_LIMITS.slippageBps), 1000),
    waitVolPct: envLimit(env.BALLAST_WAIT_VOL_PCT, DEFAULT_LIMITS.waitVolPct),
  };
}

export const REFUSE_OBLIGATION_FLAGS = ['prompt_injection', 'cancelled'] as const;
export const ASK_OBLIGATION_FLAGS = [
  'unknown_payee', 'payee_changed', 'currency_mismatch', 'ambiguous', 'needs_human_review',
  'amount_unverified', 'due_date_unverified', 'evidence_unverified', 'no_due_date', 'due_date_unclear', 'no_evidence',
] as const;

const TINYBARS_PER_HBAR = 100_000_000n;
const USDC_UNITS = 1_000_000n;

/** Round to integer of the smallest unit, always DOWN (never overspend / never over-promise). */
function floorUnits(x: number, unitsPerWhole: bigint): bigint {
  if (!Number.isFinite(x) || x < 0) throw new Error(`bad amount ${x}`);
  // toFixed(6) eliminates IEEE-754 binary float drift (e.g. 4.1 * 1e6 = 4099999.9999999995) before flooring.
  return BigInt(Math.floor(Number((x * Number(unitsPerWhole)).toFixed(6))));
}

function ceilUnits(x: number, unitsPerWhole: bigint): bigint {
  if (!Number.isFinite(x) || x < 0) throw new Error(`bad amount ${x}`);
  return BigInt(Math.ceil(Number((x * Number(unitsPerWhole)).toFixed(6))));
}

/**
 * Deterministic sizing + limit enforcement. The LLM never does this math.
 * - Decision basis: oracle price.
 * - Swap sizing: pool price (testnet pool diverges from oracle; this is disclosed in UI).
 */
export function calculate(
  o: Obligation,
  m: MarketSnapshot,
  now: Date,
  limits: Limits = DEFAULT_LIMITS,
  policy: AgentPolicy | null = null,
): CalcResult {
  const violations: string[] = [];
  const amountUsd = o.amountUsd;

  if (!Number.isFinite(amountUsd) || !(amountUsd > 0)) violations.push('amount_not_positive');
  if (!Number.isFinite(m.oracleUsdPerHbar) || !(m.oracleUsdPerHbar > 0)) violations.push('oracle_price_invalid');
  if (!Number.isFinite(m.poolUsdPerHbar) || !(m.poolUsdPerHbar > 0)) violations.push('pool_price_invalid');
  if (!Number.isFinite(limits.slippageBps) || limits.slippageBps < 0 || limits.slippageBps >= 10_000) {
    violations.push('invalid_slippage');
  }

  const rawAgeSec = Math.floor((now.getTime() - Date.parse(m.oracleUpdatedAt)) / 1000);
  const oracleAgeSec = Number.isFinite(rawAgeSec) ? Math.max(0, rawAgeSec) : Number.POSITIVE_INFINITY;
  if (!Number.isFinite(rawAgeSec) || rawAgeSec > limits.maxOracleAgeSec || rawAgeSec < -60) {
    violations.push('oracle_stale');
  }

  if (Number.isFinite(amountUsd) && amountUsd > limits.maxUsdPerPlan) violations.push('over_system_limit');
  if (policy) {
    if (policy.status !== 'active') violations.push('agent_policy_revoked');
    else if (Number.isFinite(amountUsd) && amountUsd > policy.maxUsdPerPlan) violations.push('over_agent_policy_limit');
  } else {
    violations.push('agent_policy_missing');
  }

  if (o.status !== 'open') violations.push(`obligation_${o.status}`);
  if (o.flags.includes('prompt_injection')) violations.push('prompt_injection');
  if (o.flags.includes('cancelled')) violations.push('obligation_cancelled');
  for (const f of ASK_OBLIGATION_FLAGS) {
    if (o.flags.includes(f)) violations.push(f);
  }
  if (o.conditions.some((c) => c.met !== true)) violations.push('condition_unmet');

  const inputsValid = Number.isFinite(amountUsd) && amountUsd > 0
    && Number.isFinite(m.oracleUsdPerHbar) && m.oracleUsdPerHbar > 0
    && Number.isFinite(m.poolUsdPerHbar) && m.poolUsdPerHbar > 0
    && Number.isFinite(limits.slippageBps) && limits.slippageBps >= 0 && limits.slippageBps < 10_000;
  const hbarAtOracleRaw = inputsValid ? amountUsd / m.oracleUsdPerHbar : 0;
  // gross up by slippage so that minOut still covers the bill
  const slip = limits.slippageBps / 10_000;
  const hbarToSwapRaw = inputsValid ? (amountUsd / m.poolUsdPerHbar) / (1 - slip) : 0;
  const sizingFinite = inputsValid && Number.isFinite(hbarAtOracleRaw) && Number.isFinite(hbarToSwapRaw);
  if (inputsValid && !sizingFinite) violations.push('over_system_limit');

  const hbarAtOracle = sizingFinite ? hbarAtOracleRaw : 0;
  const hbarToSwap = sizingFinite ? hbarToSwapRaw : 0;
  const tinybarsIn = sizingFinite ? ceilUnits(hbarToSwap, TINYBARS_PER_HBAR) : 0n;
  const minUsdcOutUnits = sizingFinite ? floorUnits(amountUsd, USDC_UNITS) : 0n;

  if (sizingFinite && hbarToSwap * m.oracleUsdPerHbar > limits.maxUsdPerPlan && !violations.includes('over_system_limit')) {
    violations.push('over_oracle_spend_limit');
  }
  if (!Number.isFinite(m.treasuryHbar) || (sizingFinite && m.treasuryHbar - hbarToSwap < limits.minHbarReserve)) {
    violations.push('reserve_breach');
  }

  return {
    amountUsd,
    hbarAtOracle,
    hbarToSwap,
    minUsdcOutUnits,
    oracleAgeSec,
    tinybarsIn,
    violations,
    ok: violations.length === 0,
  };
}

/** Days from `today` (YYYY-MM-DD) to `due` (YYYY-MM-DD), UTC, integer. */
export function daysUntil(today: string, due: string): number {
  const a = Date.parse(`${today}T00:00:00Z`);
  const b = Date.parse(`${due}T00:00:00Z`);
  return Math.round((b - a) / 86_400_000);
}
