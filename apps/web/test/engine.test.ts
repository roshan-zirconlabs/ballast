import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { addDoc, confirmObligation, injectAuditConfirmation, readStore, reset } from '../lib/engine';

describe('engine in mock mode', () => {
  beforeEach(async () => {
    vi.unstubAllEnvs();
    await reset();
  });

  it('evaluates the demo story, updates Northgate after audit confirmation, and never schedules non-convert decisions', async () => {
    const before = await readStore();
    expect(before.ports.mode).toBe('mock');

    const northgateBefore = before.obligations.find((o) => o.payee === 'Northgate Audit');
    const skyline = before.obligations.find((o) => o.payee === 'Skyline Hosting' && o.status === 'open');
    const skylineDup = before.obligations.find((o) => o.status === 'duplicate');
    const ivy = before.obligations.find((o) => o.payee === 'Ivy Studio');
    const urgent = before.obligations.find((o) => o.payee === 'Urgent Vendor');

    expect(northgateBefore).toBeDefined();
    expect(skyline).toBeDefined();
    expect(skylineDup).toBeDefined();
    expect(ivy).toBeDefined();
    expect(urgent).toBeDefined();

    expect(before.plans.get(northgateBefore!.id)?.finalVerdict).toBe('ask');
    expect(before.plans.get(skyline!.id)?.finalVerdict).toBe('convert');
    expect(before.plans.get(ivy!.id)?.finalVerdict).toBe('wait');
    expect(before.plans.get(skylineDup!.id)?.finalVerdict).toBe('refuse');
    expect(before.plans.get(urgent!.id)?.finalVerdict).toBe('refuse');

    for (const o of before.obligations) {
      const plan = before.plans.get(o.id);
      const exec = before.execs.get(o.id);
      expect(plan).toBeDefined();
      expect(exec).toBeDefined();

      if (plan!.finalVerdict === 'convert') {
        expect(['scheduled', 'awaiting_signature']).toContain(exec!.state.s);
        expect(before.audit.some((a) => a.msg.type === 'scheduled' && a.msg.decisionId === plan!.id)).toBe(true);
      } else {
        expect(exec!.state.s).toBe('logged');
        expect(exec!.locked).toBe(false);
        expect(before.audit.some((a) => a.msg.type === 'scheduled' && a.msg.decisionId === plan!.id)).toBe(false);
      }
    }

    const injectResult = await injectAuditConfirmation();
    expect(injectResult).toEqual({ ok: true });

    const after = await readStore();
    const northgatePlanAfter = after.plans.get(northgateBefore!.id);
    const northgateExecAfter = after.execs.get(northgateBefore!.id);

    expect(northgatePlanAfter?.finalVerdict).toBe('convert');
    expect(['scheduled', 'awaiting_signature']).toContain(northgateExecAfter?.state.s);
    expect(after.audit.some((a) => a.msg.type === 'scheduled' && a.msg.decisionId === northgatePlanAfter!.id)).toBe(true);

    expect(after.plans.get(skylineDup!.id)?.finalVerdict).toBe('refuse');
    expect(after.execs.get(skylineDup!.id)?.state.s).toBe('logged');
    expect(after.plans.get(urgent!.id)?.finalVerdict).toBe('refuse');
    expect(after.execs.get(urgent!.id)?.state.s).toBe('logged');
  });

  it('allows confirming an unknown-payee custom invoice so it can proceed to convert', async () => {
    const added = await addDoc({
      kind: 'invoice',
      from: 'billing@acme-custom.example',
      text: 'Acme Custom — Invoice AC-77\nTotal: 180.00 USDC\nDue: 2026-12-08',
    });
    expect(added).toEqual({ ok: true });
    const mid = await readStore();
    const customOb = mid.obligations.find((o) => o.payee.includes('Acme Custom'));
    expect(customOb).toBeDefined();
    expect(mid.plans.get(customOb!.id)?.finalVerdict).toBe('ask');

    const confirmed = await confirmObligation(customOb!.id, 'Approved vendor');
    expect(confirmed).toEqual({ ok: true });
    const after = await readStore();
    expect(after.plans.get(customOb!.id)?.finalVerdict).toBe('convert');
  });
});
