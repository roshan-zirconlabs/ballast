/** Plain-language text for calculator violations (shown as "Code" reasons). */
export const VIOLATION_TEXT: Record<string, string> = {
  amount_not_positive: 'Amount is not a positive number.',
  oracle_price_invalid: 'Oracle price is missing or invalid.',
  pool_price_invalid: 'Pool quote is missing or invalid.',
  oracle_stale: 'Oracle price is stale; no conversion on old data.',
  over_system_limit: 'Amount is above the system limit per plan.',
  agent_policy_revoked: 'planner.ballast.eth is revoked; the executor refuses its plans.',
  agent_policy_missing: 'No ENS policy found for the planner.',
  over_agent_policy_limit: 'Amount is above the planner’s ENS policy limit.',
  obligation_duplicate: 'Duplicate of a bill already in the queue.',
  obligation_superseded: 'Replaced by a newer version of the invoice.',
  obligation_suspicious: 'Source flagged as suspicious.',
  obligation_paid: 'Already paid.',
  prompt_injection: 'Source contains instructions aimed at the agent.',
  condition_unmet: 'A payment condition is not confirmed yet.',
  reserve_breach: 'Would drop the treasury below its HBAR reserve.',
};
export const violationText = (v: string) => VIOLATION_TEXT[v] ?? v;
