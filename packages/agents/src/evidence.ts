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

/** Strip ISO dates, Hedera dot-triples (0.0.x), and alphanumeric ref codes before extracting money numbers. */
function scrubNonAmounts(quote: string): string {
  return quote
    .replace(/\b\d{4}-\d{2}-\d{2}\b/g, ' ')
    .replace(/\b\d+\.\d+\.\d+\b/g, ' ')
    .replace(/\b[A-Za-z]{1,6}-\d[\d-]*\b/g, ' ');
}

/** Numbers that appear in a quote, thousands separators removed (excluding dates, Hedera IDs, invoice refs). */
export function numbersIn(quote: string): number[] {
  return (scrubNonAmounts(quote).match(/(?<![A-Za-z0-9.,])\d[\d,]*(?:\.\d+)?(?![A-Za-z0-9.])/g) ?? [])
    .map((n) => Number(n.replace(/,/g, '')))
    .filter(Number.isFinite);
}

/** A verified quote that literally contains `value` (e.g. 500 matches "500.00 USDC"). */
export function quoteStatesAmount(e: Evidence, value: number, docs: SourceDoc[]): boolean {
  return quoteIsVerbatim(e, docs) && numbersIn(e.quote).some((n) => Math.abs(n - value) < 0.005);
}

const RELATIVE_OR_HUMAN_DATE = /\b(?:today|tomorrow|due\s+(?:on\s+)?receipt|net\s+\d+|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\s+\d{1,2}(?:,?\s+\d{4})?)\b|\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/i;

/** A verified quote for a date: ISO dates must match `value`, or explicit relative/human date wording must appear. */
export function quoteSupportsDate(e: Evidence, value: string, docs: SourceDoc[]): boolean {
  if (!quoteIsVerbatim(e, docs)) return false;
  const iso = e.quote.match(/\b\d{4}-\d{2}-\d{2}\b/g);
  if (iso) return iso.includes(value);
  return RELATIVE_OR_HUMAN_DATE.test(e.quote);
}
