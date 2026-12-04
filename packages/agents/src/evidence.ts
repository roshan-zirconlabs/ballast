/**
 * Anti-hallucination guarantee: every Evidence.quote must be an exact substring of the
 * text of the document it cites. Claims that fail are dropped and the obligation flagged.
 */
import type { Evidence, SourceDoc } from '@ballast/core';

export function quoteIsVerbatim(e: Evidence, docs: SourceDoc[]): boolean {
  if (typeof e.quote !== 'string' || e.quote.trim().length === 0) return false;
  const doc = docs.find((d) => d.id === e.sourceId);
  return !!doc && doc.text.includes(e.quote);
}

/** Split evidence into verified (kept) and rejected (dropped). */
export function partitionEvidence(ev: Evidence[], docs: SourceDoc[]): { kept: Evidence[]; dropped: Evidence[] } {
  const kept: Evidence[] = []; const dropped: Evidence[] = [];
  for (const e of ev) (quoteIsVerbatim(e, docs) ? kept : dropped).push(e);
  return { kept, dropped };
}

/** Numbers that appear in a quote, thousands separators removed. */
export function numbersIn(quote: string): number[] {
  return (quote.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((n) => Number(n.replace(/,/g, ''))).filter(Number.isFinite);
}

/** A verified quote that literally contains `value` (e.g. 500 matches "500.00 USDC"). */
export function quoteStatesAmount(e: Evidence, value: number, docs: SourceDoc[]): boolean {
  return quoteIsVerbatim(e, docs) && numbersIn(e.quote).some((n) => Math.abs(n - value) < 0.005);
}

/** A verified quote for a date: if it contains an ISO date it must be `value`; relative wording ("due today") is accepted. */
export function quoteSupportsDate(e: Evidence, value: string, docs: SourceDoc[]): boolean {
  if (!quoteIsVerbatim(e, docs)) return false;
  const iso = e.quote.match(/\d{4}-\d{2}-\d{2}/g);
  return !iso || iso.includes(value);
}
