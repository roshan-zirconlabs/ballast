import type { AgentRole } from '@ballast/core';
import type { LlmClient, LlmRequest } from '../src/llm.js';
import type { RawObligation, ReaderOutput } from '../src/reader.js';

/** Scripted LLM: per role, a queue of responses (string = raw text, Error = thrown) or a function. */
export class FakeLlm implements LlmClient {
  calls: LlmRequest[] = [];
  constructor(private script: Partial<Record<AgentRole, Array<string | Error | object> | ((req: LlmRequest) => string)>>) {}
  async complete(req: LlmRequest): Promise<string> {
    this.calls.push(req);
    const s = this.script[req.role];
    if (!s) throw new Error(`no script for ${req.role}`);
    if (typeof s === 'function') return s(req);
    const next = s.length > 1 ? s.shift()! : s[0];
    if (next === undefined) throw new Error(`script for ${req.role} exhausted`);
    if (next instanceof Error) throw next;
    return typeof next === 'string' ? next : JSON.stringify(next);
  }
  count(role: AgentRole) { return this.calls.filter((c) => c.role === role).length; }
}

export function rawObligation(over: Partial<RawObligation> = {}): RawObligation {
  return {
    key: 'NA-311', invoiceRef: 'NA-311', payee: 'Northgate Audit', payTo: '0.0.5005',
    amount: { value: 500, currency: 'USDC', sourceId: 'inv-na-311', quote: 'Amount due: 500.00 USDC' },
    adjustments: [],
    dueDate: { value: '2026-12-12', sourceId: 'inv-na-311', quote: 'Due date: 2026-12-12' },
    conditions: [], status: 'open', duplicateOfKey: null, supersedesKey: null, flags: [],
    evidence: [{ sourceId: 'inv-na-311', quote: 'INVOICE NA-311' }], notes: '',
    ...over,
  };
}

export const readerOut = (obligations: RawObligation[], injectionSourceIds: string[] = []): ReaderOutput => ({ injectionSourceIds, obligations });
