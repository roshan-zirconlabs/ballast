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

const TINYBARS_PER_HBAR = 100_000_000n;
const USDC_UNITS = 1_000_000n;

/** Round to integer of the smallest unit, always DOWN (never overspend / never over-promise). */
function floorUnits(x: number, unitsPerWhole: bigint): bigint {
  if (!Number.isFinite(x) || x < 0) throw new Error(`bad amount ${x}`);
  // integer math on micro-units avoids float drift for amounts < 9e9
  return BigInt(Math.floor(x * Number(unitsPerWhole)));
}

function ceilUnits(x: number, unitsPerWhole: bigint): bigint {
  if (!Number.isFinite(x) || x < 0) throw new Error(`bad amount ${x}`);
  return BigInt(Math.ceil(x * Number(unitsPerWhole)));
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

  if (!(amountUsd > 0)) violations.push('amount_not_positive');
  if (!(m.oracleUsdPerHbar > 0)) violations.push('oracle_price_invalid');
  if (!(m.poolUsdPerHbar > 0)) violations.push('pool_price_invalid');

  const oracleAgeSec = Math.max(0, Math.floor((now.getTime() - Date.parse(m.oracleUpdatedAt)) / 1000));
  if (!Number.isFinite(oracleAgeSec) || oracleAgeSec > limits.maxOracleAgeSec) violations.push('oracle_stale');

  if (amountUsd > limits.maxUsdPerPlan) violations.push('over_system_limit');
  if (policy) {
    if (policy.status !== 'active') violations.push('agent_policy_revoked');
    else if (amountUsd > policy.maxUsdPerPlan) violations.push('over_agent_policy_limit');
  } else {
    violations.push('agent_policy_missing');
  }

  if (o.status !== 'open') violations.push(`obligation_${o.status}`);
  if (o.flags.includes('prompt_injection')) violations.push('prompt_injection');
  if (o.conditions.some((c) => c.met !== true)) violations.push('condition_unmet');

  const valid = amountUsd > 0 && m.oracleUsdPerHbar > 0 && m.poolUsdPerHbar > 0;
  const hbarAtOracle = valid ? amountUsd / m.oracleUsdPerHbar : 0;
  // gross up by slippage so that minOut still covers the bill
  const slip = limits.slippageBps / 10_000;
  const hbarToSwap = valid ? (amountUsd / m.poolUsdPerHbar) / (1 - slip) : 0;
  const tinybarsIn = valid ? ceilUnits(hbarToSwap, TINYBARS_PER_HBAR) : 0n;
  const minUsdcOutUnits = valid ? floorUnits(amountUsd, USDC_UNITS) : 0n;

  if (valid && m.treasuryHbar - hbarToSwap < limits.minHbarReserve) violations.push('reserve_breach');

  return {
    amountUsd,
    hbarAtOracle,
    hbarToSwap,
    tinybarsIn,
    minUsdcOutUnits,
    oracleAgeSec,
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
