import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import type { Decision, Obligation, SourceDoc } from '@ballast/core';
import { billKey, carryOverExecutions, type ExecRecord } from '../lib/engine';

const docs = [
  { id: 'inv-sh-88', kind: 'invoice' },
  { id: 'inv-sh-88-resend', kind: 'invoice' },
  { id: 'chat-fin-1', kind: 'chat' },
] as SourceDoc[];

const ob = (id: string, src: string[], amountUsd = 310): Obligation => ({
  id, payee: 'Skyline Hosting', amountUsd, currency: 'USDC', dueDate: '2026-12-09', conditions: [],
  status: 'open', flags: [], evidence: src.map((sourceId) => ({ sourceId, quote: 'Total: 310.00 USDC' })),
});

const executed = { state: { s: 'executed', txId: 't', usdcOut: '312000000' }, decisionHcs: null, signedBy: null, resultHcs: null, locked: true } as unknown as ExecRecord;

describe('re-reading the bills never pays one twice', () => {
  it('keys a bill by its invoice documents and amount, not by the model-chosen id', () => {
    expect(billKey(ob('obl-sh-88', ['inv-sh-88', 'chat-fin-1']), docs)).toBe(billKey(ob('obl-inv-sh-88', ['inv-sh-88']), docs));
    expect(billKey(ob('a', ['inv-sh-88']), docs)).not.toBe(billKey(ob('b', ['inv-sh-88-resend']), docs));
    expect(billKey(ob('a', ['inv-sh-88']), docs)).not.toBe(billKey(ob('b', ['inv-sh-88'], 420), docs));
  });

  it('moves an executed swap onto the new id and marks the bill paid', () => {
    const prev = [ob('obl-sh-88', ['inv-sh-88'])];
    const next = [ob('obl-inv-sh-88', ['inv-sh-88']), ob('obl-inv-sh-88-resend', ['inv-sh-88-resend'])];
    const maps = {
      execs: new Map([['obl-sh-88', executed]]),
      plans: new Map([['obl-sh-88', { id: 'd1' } as Decision]]),
      provenance: new Map([['obl-sh-88', { reader: 'r', planner: 'p', challenger: 'c' }]]),
      tokens: new Map([['obl-sh-88', 43]]),
    };
    expect(carryOverExecutions(prev, next, docs, maps)).toBe(1);
    expect(maps.execs.get('obl-inv-sh-88')).toBe(executed);
    expect(maps.plans.get('obl-inv-sh-88')?.id).toBe('d1');
    expect(maps.tokens.get('obl-inv-sh-88')).toBe(43);
    expect(next[0]!.status).toBe('paid');
    expect(maps.execs.has('obl-inv-sh-88-resend')).toBe(false);
  });

  it('leaves bills alone when nothing was scheduled or paid', () => {
    const logged = { state: { s: 'logged' }, decisionHcs: null, signedBy: null, resultHcs: null, locked: false } as unknown as ExecRecord;
    const maps = { execs: new Map([['obl-sh-88', logged]]), plans: new Map(), provenance: new Map(), tokens: new Map() };
    expect(carryOverExecutions([ob('obl-sh-88', ['inv-sh-88'])], [ob('obl-inv-sh-88', ['inv-sh-88'])], docs, maps)).toBe(0);
  });
});
