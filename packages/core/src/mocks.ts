/** In-memory port implementations so any package can run without the others. */
import type { AuditLog, PolicyRegistry, PriceFeed, SwapRequest, SwapScheduler } from './ports.js';
import type { AgentPolicy, AgentRole, AuditMessage, ExecState, HcsReceipt } from './types.js';
import { demoMarket, demoPolicies } from './fixtures.js';

export class MockPriceFeed implements PriceFeed {
  async snapshot() { return demoMarket(); }
}

export class MockAuditLog implements AuditLog {
  seq = 0;
  readonly messages: { msg: AuditMessage; receipt: HcsReceipt }[] = [];
  async publish(msg: AuditMessage): Promise<HcsReceipt> {
    const receipt: HcsReceipt = {
      topicId: '0.0.0-mock', sequence: ++this.seq, consensusAt: new Date().toISOString(), txId: `mock@${Date.now()}`,
    };
    this.messages.push({ msg, receipt });
    return receipt;
  }
}

export class MockSwapScheduler implements SwapScheduler {
  private store = new Map<string, { req: SwapRequest; signed: boolean }>();
  async schedule(req: SwapRequest) {
    const scheduleId = `0.0.${900000 + this.store.size}`;
    this.store.set(scheduleId, { req, signed: false });
    return { scheduleId, txId: `mock-sched@${Date.now()}`, expiresAt: new Date(Date.now() + 30 * 60_000).toISOString() };
  }
  /** test helper: simulates the human signature */
  sign(scheduleId: string) { const e = this.store.get(scheduleId); if (e) e.signed = true; }
  async status(scheduleId: string): Promise<ExecState> {
    const e = this.store.get(scheduleId);
    if (!e) return { s: 'failed', reason: 'unknown schedule', scheduleId };
    const hcs: HcsReceipt = { topicId: '0.0.0-mock', sequence: 0, consensusAt: '', txId: '' };
    return e.signed
      ? { s: 'executed', hcs, scheduleId, txId: `mock-exec@${Date.now()}`, usdcOut: e.req.minUsdcOutUnits.toString() }
      : { s: 'awaiting_signature', hcs, scheduleId, expiresAt: '' };
  }
}

export class MockPolicyRegistry implements PolicyRegistry {
  private m = new Map<AgentRole, AgentPolicy>(demoPolicies.map((p) => [p.role, { ...p }]));
  async get(role: AgentRole) { return this.m.get(role) ?? null; }
  async set(p: AgentPolicy) { this.m.set(p.role, { ...p }); return `mock-ens-tx-${Date.now()}`; }
  async revoke(role: AgentRole) {
    const p = this.m.get(role);
    if (p) this.m.set(role, { ...p, status: 'revoked', updatedAt: new Date().toISOString() });
    return `mock-ens-tx-${Date.now()}`;
  }
}
