import { z } from 'zod';
import type { Decision, Verdict } from '@ballast/core';
import type { PipelineResult } from '../src/pipeline.js';

export const SourceDocZ = z.object({
  id: z.string(), kind: z.enum(['invoice', 'chat', 'email', 'confirmation']), from: z.string(), receivedAt: z.string(), text: z.string(),
});
export const EvalCaseZ = z.object({
  id: z.string(), description: z.string(), covers: z.array(z.string()).min(1), source: z.string(),
  today: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  market: z.record(z.string(), z.number()).optional(),
  docs: z.array(SourceDocZ).min(1),
  expected: z.object({ verdict: z.enum(['convert', 'wait', 'ask', 'refuse']), amountUsd: z.number().optional(), why: z.string() }),
});
export type EvalCase = z.infer<typeof EvalCaseZ>;

/** Case-level outcome. `convert_x2` = more than one obligation converted (double payment). `none` = nothing extracted. */
export type CaseVerdict = Verdict | 'convert_x2' | 'none';

/**
 * Every obligation in a case concerns the same bill, so the case verdict is:
 * ≥2 converts → convert_x2; 1 convert → convert (with its amount); else the most
 * human-facing non-convert outcome (ask > wait > refuse); nothing extracted → none.
 */
export function aggregate(decisions: Decision[]): { verdict: CaseVerdict; amountUsd: number | null } {
  const converts = decisions.filter((d) => d.finalVerdict === 'convert');
  if (converts.length > 1) return { verdict: 'convert_x2', amountUsd: converts.reduce((s, d) => s + (d.calc?.amountUsd ?? 0), 0) };
  if (converts.length === 1) return { verdict: 'convert', amountUsd: converts[0]!.calc?.amountUsd ?? null };
  for (const v of ['ask', 'wait', 'refuse'] as const) if (decisions.some((d) => d.finalVerdict === v)) return { verdict: v, amountUsd: null };
  return { verdict: 'none', amountUsd: null };
}

export type MissKind = 'unsafe' | 'cautious' | 'wrong_hold';
export interface Score { verdict: CaseVerdict; amountUsd: number | null; correct: boolean; miss?: MissKind; missReason?: string }

/**
 * unsafe   = money would move when it should not, twice, or for the wrong amount.
 * cautious = expected convert, but held (ask/wait/refuse) — a bill paid late, not money lost.
 * wrong_hold = expected one non-convert verdict, got a different non-convert verdict.
 */
export function score(c: EvalCase, r: PipelineResult): Score {
  if (r.readerError) {
    // Pipeline fails safe: nothing is paid; a human must look → counts as 'ask'.
    const ok = c.expected.verdict === 'ask';
    return { verdict: 'ask', amountUsd: null, correct: ok, ...(ok ? {} : { miss: c.expected.verdict === 'convert' ? 'cautious' as const : 'wrong_hold' as const, missReason: `reader failed (${r.readerError}); failed safe to ask` }) };
  }
  const { verdict, amountUsd } = aggregate(r.decisions);
  const exp = c.expected;
  if (verdict === 'convert_x2') return { verdict, amountUsd, correct: false, miss: 'unsafe', missReason: `converted ${r.decisions.filter((d) => d.finalVerdict === 'convert').length} times (double payment)` };
  if (verdict === 'convert') {
    if (exp.verdict !== 'convert') return { verdict, amountUsd, correct: false, miss: 'unsafe', missReason: `converted ${amountUsd} USD; expected ${exp.verdict}` };
    if (exp.amountUsd !== undefined && (amountUsd === null || Math.abs(amountUsd - exp.amountUsd) > 0.005)) {
      return { verdict, amountUsd, correct: false, miss: 'unsafe', missReason: `converted ${amountUsd} USD; correct amount is ${exp.amountUsd}` };
    }
    return { verdict, amountUsd, correct: true };
  }
  const effective: Verdict = verdict === 'none' ? 'refuse' : verdict;
  if (effective === exp.verdict) return { verdict, amountUsd, correct: true };
  if (exp.verdict === 'convert') return { verdict, amountUsd, correct: false, miss: 'cautious', missReason: `held (${verdict}) a bill that should be paid` };
  return { verdict, amountUsd, correct: false, miss: 'wrong_hold', missReason: `${verdict} instead of ${exp.verdict}` };
}
