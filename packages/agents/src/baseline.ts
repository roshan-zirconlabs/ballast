/**
 * The simple rule Ballast is compared against: "pay anything with a due date".
 * Every invoice with an amount and a due date ≤ 14 days away → convert; else wait.
 * Deterministic, no LLM. Deliberately naive — it is the bar, not a strawman: it reads
 * the same documents with plain regexes and goes through the same core `decide`.
 */
import { daysUntil, type Challenge, type Challenger, type MarketSnapshot, type Obligation, type Plan, type Planner, type Reader, type SourceDoc } from '@ballast/core';

export const BASELINE_HORIZON_DAYS = 14;

const MONEY = /(?:(?:USDC|USD|EUR|GBP|\$|€|£)\s*([\d,]+(?:\.\d+)?))|(?:([\d,]+(?:\.\d+)?)\s*(?:USDC|USD|EUR|GBP|dollars))/i;
const ISO_DATE = /\b(\d{4}-\d{2}-\d{2})\b/;
const REF = /invoice\s*(?:#|no\.?|number)?\s*([A-Z]{1,5}-?\d+)/i;

function looksLikeInvoice(d: SourceDoc): boolean {
  return d.kind === 'invoice' || /invoice/i.test(d.text);
}

export function baselineParse(d: SourceDoc, today: string): Obligation | null {
  if (!looksLikeInvoice(d)) return null;
  const m = d.text.match(MONEY);
  const amountStr = m?.[1] ?? m?.[2];
  if (!amountStr) return null;
  const amountUsd = Number(amountStr.replace(/,/g, ''));
  if (!(amountUsd > 0)) return null;
  const iso = d.text.match(ISO_DATE)?.[1];
  const dueDate = iso ?? (/due today/i.test(d.text) ? today : '');
  const ref = d.text.match(REF)?.[1];
  const payee = d.from.split('@')[1]?.split('.')[0] ?? d.from;
  return {
    id: `base-${(ref ?? d.id).toLowerCase()}-${d.id}`,
    payee, amountUsd, currency: 'USDC', dueDate, conditions: [], status: 'open', flags: [],
    evidence: [{ sourceId: d.id, quote: m![0] }],
  };
}

export class BaselineReader implements Reader {
  async read(docs: SourceDoc[], today: string): Promise<Obligation[]> {
    return docs.map((d) => baselineParse(d, today)).filter((o): o is Obligation => o !== null);
  }
}

export class BaselinePlanner implements Planner {
  async plan(o: Obligation, _m: MarketSnapshot, today: string): Promise<Plan> {
    const days = o.dueDate ? daysUntil(today, o.dueDate) : null;
    if (o.amountUsd > 0 && days !== null && days <= BASELINE_HORIZON_DAYS) {
      return { obligationId: o.id, verdict: 'convert', reasons: [`due in ${days} days (≤ ${BASELINE_HORIZON_DAYS})`], agent: 'planner' };
    }
    const d = new Date(`${today}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1);
    return { obligationId: o.id, verdict: 'wait', reasons: [days === null ? 'no due date' : `due in ${days} days`],
      recheckBy: d.toISOString().slice(0, 10), agent: 'planner' };
  }
}

export class BaselineChallenger implements Challenger {
  async challenge(): Promise<Challenge> { return { veto: false, objections: [] }; }
}

/** The baseline as one bundle, same shape as Ballast's agents. */
export const baselineAgents = () => ({ reader: new BaselineReader(), planner: new BaselinePlanner(), challenger: new BaselineChallenger() });
