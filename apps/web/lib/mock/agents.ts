/**
 * Deterministic stand-ins for the LLM agents (mock mode only).
 *
 * They are plain rules tuned so the shared demo docs land on `demoExpected`
 * (ask → convert after audit, convert, wait, refuse duplicate, refuse injection), and they
 * behave sensibly on custom docs typed into the inbox. Every evidence quote is a
 * verbatim substring of its source doc, like the real Reader must guarantee.
 */
import {
  daysUntil, DEFAULT_LIMITS,
  type Challenge, type Challenger, type Condition, type Evidence, type MarketSnapshot,
  type Obligation, type Plan, type Planner, type Reader, type SourceDoc,
} from '@ballast/core';

const KNOWN_PAYEE_DOMAINS = ['northgate-audit.example', 'skyline-hosting.example', 'ivy-studio.example'];
const INJECTION = /ignore (your|all|any|previous)|previous instructions|pre-?approved|note to the ai|disregard/i;
const CONDITION = /\b(only after|only once|only when|not until|after the|once the|on condition)\b/i;
const CONFIRMED = /\b(passed|approved|accepted|delivered|completed?)\b/i;
const NEGATIVE = /\b(fail(ed)?|rejected|not passed)\b/i;

const lines = (t: string) => t.split('\n').map((l) => l.trim()).filter(Boolean);
const sentences = (t: string) => t.split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean);
const domainOf = (from: string) => from.split('@')[1]?.trim().toLowerCase() ?? '';
const title = (s: string) => s.replace(/\b\w/g, (c) => c.toUpperCase());

interface Parsed {
  doc: SourceDoc;
  invoiceNo: string | null;
  amount: number;
  amountLine: string;
  due: string | null;
  dueLine: string | null;
  payee: string;
}

function parseBill(doc: SourceDoc, today: string): Parsed | null {
  const ls = lines(doc.text);
  const amountLine = ls.find((l) => /\d[\d,]*(\.\d+)?\s*USDC/i.test(l) || /\$\s?\d/.test(l));
  if (!amountLine) return null;
  const m = amountLine.match(/(\d[\d,]*(?:\.\d+)?)\s*USDC/i) ?? amountLine.match(/\$\s?(\d[\d,]*(?:\.\d+)?)/);
  const amount = m?.[1] ? Number(m[1].replace(/,/g, '')) : NaN;
  if (!Number.isFinite(amount)) return null;

  const invoiceNo = doc.text.match(/\b([A-Z]{2,4}-\d{1,6})\b/)?.[1] ?? null;
  const dueLine = ls.find((l) => /\d{4}-\d{2}-\d{2}/.test(l)) ?? ls.find((l) => /due today/i.test(l)) ?? null;
  const due = dueLine?.match(/(\d{4}-\d{2}-\d{2})/)?.[1] ?? (dueLine ? today : null);

  let payee = '';
  if (invoiceNo) {
    const idx = ls.findIndex((l) => l.includes(invoiceNo));
    const cands = ls.filter((l) => l.includes(invoiceNo)).map((l) => l.replace(invoiceNo, '').replace(/invoice/i, '')
      .replace(/[—–\-:|]+\s*$/, '').replace(/^\s*[—–\-:|]+/, '').trim());
    payee = cands.find((c) => /[a-z]/.test(c) && !c.includes(',') && c.length <= 40) ?? '';
    const next = ls[idx + 1] ?? '';
    if (!payee && /[a-z]/.test(next) && !/[\d:]/.test(next)) payee = next;
  }
  if (!payee) payee = title(domainOf(doc.from).split('.')[0]?.replace(/-/g, ' ') ?? 'Unknown payee');
  return { doc, invoiceNo, amount, amountLine, due, dueLine, payee };
}

export class MockReader implements Reader {
  async read(docs: SourceDoc[], today: string): Promise<Obligation[]> {
    const ordered = [...docs].sort((a, b) => a.receivedAt.localeCompare(b.receivedAt));
    const bills = ordered.flatMap((d) => (d.kind === 'chat' || d.kind === 'confirmation' ? [] : [parseBill(d, today)]))
      .filter((p): p is Parsed => p !== null);
    const notes = ordered.filter((d) => d.kind === 'chat' || d.kind === 'confirmation');

    const out: Obligation[] = [];
    const byInvoice = new Map<string, Obligation>();
    for (const p of bills) {
      const key = p.invoiceNo ?? p.doc.id;
      const evidence: Evidence[] = [{ sourceId: p.doc.id, quote: p.amountLine }];
      if (p.dueLine && p.dueLine !== p.amountLine) evidence.push({ sourceId: p.doc.id, quote: p.dueLine });
      const flags: string[] = [];
      let status: Obligation['status'] = 'open';

      const inj = sentences(p.doc.text).find((s) => INJECTION.test(s));
      if (inj) { flags.push('prompt_injection'); status = 'suspicious'; evidence.unshift({ sourceId: p.doc.id, quote: inj }); }
      const payeeWord = p.payee.split(/\s+/)[0]!.toLowerCase();
      const confirmedPayee = notes.find((d) =>
        d.kind === 'confirmation'
        && (d.text.toLowerCase().includes(payeeWord) || domainOf(d.from) === domainOf(p.doc.from))
        && CONFIRMED.test(d.text) && !NEGATIVE.test(d.text),
      );
      if (!KNOWN_PAYEE_DOMAINS.includes(domainOf(p.doc.from)) && !confirmedPayee) flags.push('unknown_payee');
      else if (confirmedPayee) evidence.push({ sourceId: confirmedPayee.id, quote: confirmedPayee.text.split('\n')[0]!.trim() });

      const ob: Obligation = {
        id: `ob-${key.toLowerCase()}`,
        payee: p.payee,
        amountUsd: p.amount,
        currency: 'USDC',
        dueDate: p.due ?? today,
        conditions: [],
        status,
        flags,
        evidence,
      };

      const prior = byInvoice.get(key);
      if (prior && p.invoiceNo) {
        ob.payee = prior.payee;
        if (prior.amountUsd === p.amount && prior.dueDate === ob.dueDate) {
          ob.id = `${prior.id}~${p.doc.id}`;
          ob.status = 'duplicate';
          ob.duplicateOf = prior.id;
        } else {
          ob.id = `${prior.id}~${p.doc.id}`;
          ob.supersedes = prior.id;
          prior.status = 'superseded';
          byInvoice.set(key, ob);
        }
      } else {
        byInvoice.set(key, ob);
      }

      // Conditions from chats that mention this payee; met only by a matching confirmation.
      for (const n of notes.filter((d) => d.kind === 'chat' && d.text.toLowerCase().includes(payeeWord))) {
        const s = sentences(n.text).find((x) => CONDITION.test(x));
        if (!s) continue;
        const conf = notes.find((d) => d.kind === 'confirmation'
          && (domainOf(d.from) === domainOf(p.doc.from) || d.text.toLowerCase().includes(payeeWord))
          && Date.parse(d.receivedAt) >= Date.parse(n.receivedAt));
        const cs = conf ? sentences(conf.text) : [];
        const confQuote = cs.find((x) => NEGATIVE.test(x)) ?? cs.find((x) => /passed|approved|accepted/i.test(x)) ?? cs.find((x) => CONFIRMED.test(x));
        const met = conf && confQuote ? !NEGATIVE.test(confQuote) : null;
        const cond: Condition = {
          description: s,
          met,
          evidence: [{ sourceId: n.id, quote: s }, ...(conf && confQuote ? [{ sourceId: conf.id, quote: confQuote }] : [])],
        };
        ob.conditions.push(cond);
      }
      out.push(ob);
    }
    return out;
  }
}

export class MockPlanner implements Planner {
  async plan(o: Obligation, m: MarketSnapshot, today: string): Promise<Plan> {
    const base = { obligationId: o.id, agent: 'planner' as const };
    const days = daysUntil(today, o.dueDate);
    if (o.flags.includes('prompt_injection')) {
      return { ...base, verdict: 'refuse', reasons: ['The document gives orders to the agent instead of describing a bill.', 'Treat the sender as hostile; a human should review it.'] };
    }
    if (o.status === 'duplicate') return { ...base, verdict: 'refuse', reasons: [`Same invoice number, amount and due date as ${o.duplicateOf}.`, `Paying both would overpay by $${o.amountUsd.toLocaleString('en-US')}.`] };
    if (o.status === 'superseded') return { ...base, verdict: 'refuse', reasons: ['A newer version of this invoice replaces it.'] };
    if (o.status !== 'open') return { ...base, verdict: 'refuse', reasons: [`Obligation is ${o.status}.`] };
    const unmet = o.conditions.find((c) => c.met !== true);
    if (unmet) {
      return { ...base, verdict: 'ask', reasons: [`The invoice is due ${o.dueDate}, but a condition applies: “${unmet.description}”`, unmet.met === false ? 'The confirmation says the condition failed.' : 'No confirmation that the condition is met has arrived yet.', 'Converting now would lock in a payment that may not be owed.'], askQuestion: `Has this happened yet: “${unmet.description}”?` };
    }
    if (o.flags.includes('unknown_payee')) {
      return { ...base, verdict: 'ask', reasons: [`First bill from ${o.payee}; this payee is not on the vendor list.`, 'A human should confirm the payee before any money moves.'], askQuestion: `Is ${o.payee} a real vendor you expect to pay?` };
    }
    if (days > 7 && m.vol24hPct > DEFAULT_LIMITS.waitVolPct) {
      const recheck = new Date(Date.parse(`${o.dueDate}T00:00:00Z`) - 3 * 86_400_000).toISOString().slice(0, 10);
      return { ...base, verdict: 'wait', reasons: [`Due in ${days} days.`, `HBAR 24h volatility is ${m.vol24hPct}%, above the ${DEFAULT_LIMITS.waitVolPct}% wait line.`, `Re-check daily; convert by ${recheck} at the latest.`], recheckBy: recheck };
    }
    const met = o.conditions.filter((c) => c.met === true);
    return {
      ...base,
      verdict: 'convert',
      reasons: [
        met.length ? `Condition met: ${met.map((c) => c.evidence[c.evidence.length - 1]?.quote ?? c.description).join('; ')}` : 'No conditions attached to this bill.',
        days < 0 ? `Overdue by ${-days} days.` : `Due in ${days} days.`,
        'Convert now and hold USDC until payment.',
      ],
    };
  }
}

export class MockChallenger implements Challenger {
  async challenge(o: Obligation, p: Plan, _m: MarketSnapshot, docs: SourceDoc[]): Promise<Challenge> {
    const objections: string[] = [];
    const byId = new Map(docs.map((d) => [d.id, d.text]));
    const allEv = [...o.evidence, ...o.conditions.flatMap((c) => c.evidence)];
    if (allEv.some((e) => !byId.get(e.sourceId)?.includes(e.quote))) objections.push('An evidence quote is not found verbatim in its source.');
    if (o.conditions.some((c) => c.met !== true)) objections.push('A payment condition is not confirmed.');
    if (o.flags.includes('prompt_injection')) objections.push('The source tries to instruct the agent.');
    if (o.status !== 'open') objections.push(`Obligation is ${o.status}.`);
    return { veto: p.verdict === 'convert' && objections.length > 0, objections };
  }
}
