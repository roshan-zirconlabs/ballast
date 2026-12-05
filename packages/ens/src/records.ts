import type { AgentPolicy, AgentRole } from '@ballast/core';
import { AGENT_CONTEXT_KEY } from './standards.js';

/** Roles Ballast publishes on ENS. */
export const ROLES: readonly AgentRole[] = ['reader', 'challenger', 'planner'] as const;

/** Text-record keys. See FACTS.md §5 for the conventions behind each. */
export const KEYS = {
  status: 'ballast.status',
  maxUsdPerPlan: 'ballast.maxUsdPerPlan',
  role: 'ballast.role',
  updatedAt: 'ballast.updatedAt',
  manager: 'ballast.manager',
  description: 'description', // ENSIP-5 global
  url: 'url', // ENSIP-5 global
  agentContext: AGENT_CONTEXT_KEY, // ENSIP-26
} as const;

/** Keys the executor needs to build a policy. All must be present and valid. */
export const POLICY_KEYS = [KEYS.status, KEYS.maxUsdPerPlan, KEYS.role, KEYS.updatedAt] as const;

export function isRole(x: unknown): x is AgentRole {
  return typeof x === 'string' && (ROLES as readonly string[]).includes(x);
}

export function agentEnsName(role: AgentRole, parent: string): string {
  return `${role}.${parent}`;
}

/** Policy → the four policy text records. */
export function policyToTexts(p: AgentPolicy): Record<string, string> {
  if (!Number.isFinite(p.maxUsdPerPlan) || p.maxUsdPerPlan < 0) {
    throw new Error(`maxUsdPerPlan must be a finite number >= 0, got ${p.maxUsdPerPlan}`);
  }
  return {
    [KEYS.status]: p.status,
    [KEYS.maxUsdPerPlan]: String(p.maxUsdPerPlan),
    [KEYS.role]: p.role,
    [KEYS.updatedAt]: p.updatedAt,
  };
}

const DECIMAL = /^\d+(\.\d+)?$/;

/**
 * Strict parse. Any missing or malformed field → null, so the executor refuses.
 * `texts` values are what ENS returned (null = no record).
 */
export function textsToPolicy(
  role: AgentRole,
  ens: string,
  texts: Record<string, string | null | undefined>,
): AgentPolicy | null {
  const status = texts[KEYS.status];
  const max = texts[KEYS.maxUsdPerPlan];
  const recRole = texts[KEYS.role];
  const updatedAt = texts[KEYS.updatedAt];
  if (status !== 'active' && status !== 'revoked') return null;
  if (recRole !== role) return null;
  if (typeof max !== 'string' || !DECIMAL.test(max)) return null;
  const maxUsdPerPlan = Number(max);
  if (!Number.isFinite(maxUsdPerPlan)) return null;
  if (typeof updatedAt !== 'string' || updatedAt.length === 0 || Number.isNaN(Date.parse(updatedAt))) return null;
  return { ens, role, status, maxUsdPerPlan, updatedAt };
}
