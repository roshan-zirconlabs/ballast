import 'server-only';
/**
 * Server-side orchestration. One in-memory store per server process (no DB).
 *
 * Pipeline per run:
 *   ingest docs → Reader → for each obligation: Planner → Challenger → ENS policy →
 *   decide() (code has the last word) → publish decision hash to the AuditLog →
 *   only if convert AND the hash landed: schedule the swap → (human signs) → poll → result to AuditLog.
 *
 * Invariants kept here:
 *  - No swap is scheduled unless its decision hash was published first.
 *  - Obligations with a live schedule or an executed swap are never re-decided (no double pay).
 *  - A revoked planner invalidates any unsigned schedule it produced.
 */
import {
  auditConfirmation, daysUntil, decide, DEFAULT_LIMITS, limitsFromEnv, demoDocs, demoPolicies,
  type AgentPolicy, type AgentRole, type AuditMessage, type Challenge, type Decision,
  type ExecState, type HcsReceipt, type Limits, type MarketSnapshot, type Obligation, type SourceDoc,
} from '@ballast/core';
import { createPorts } from './wiring';
import type { LiveGovernanceInfo, Ports } from './ports';

export const ROLES: AgentRole[] = ['reader', 'challenger', 'planner'];
const SCHEDULE_TTL_MS = 30 * 60_000;

export function readLimits(env: Record<string, string | undefined> = process.env): Limits {
  return limitsFromEnv(env);
}

export interface ExecRecord {
  state: ExecState;
  decisionHcs: HcsReceipt | null;
  signedBy: { account: string; txId: string | null } | null;
  resultHcs: HcsReceipt | null;
  locked: boolean;
}

export interface Store {
  ports: Ports;
  docs: SourceDoc[];
  obligations: Obligation[];
  plans: Map<string, Decision>;
  provenance: Map<string, { reader: string; planner: string; challenger: string }>;
  readerModel: string;
  execs: Map<string, ExecRecord>;
  tokens: Map<string, number>;
  nextToken: number;
  audit: { msg: AuditMessage; receipt: HcsReceipt }[];
  policies: Record<AgentRole, AgentPolicy | null>;
  ensTx: Partial<Record<AgentRole, string>>;
  market: MarketSnapshot | null;
  governance: LiveGovernanceInfo | null;
  lastMarketRefreshMs: number;
  errors: { rpc: string | null; agents: string | null; ens: string | null; live: string | null; governance: string | null };
  docSeq: number;
  updatedAt: string;
}

const g = globalThis as unknown as { __ballast?: Promise<Store>; __ballastLock?: Promise<unknown> };

async function freshStore(): Promise<Store> {
  let ports: Ports;
  const errors: Store['errors'] = { rpc: null, agents: null, ens: null, live: null, governance: null };
  try {
    ports = await createPorts();
  } catch (e) {
    // Live requested but not available: keep the app up and say so, never fall back to fake data silently.
    errors.live = msg(e);
    const { createMockPorts } = await import('./ports');
    ports = { ...createMockPorts(), mode: 'live', demo: null };
  }
  const initialAudit = await ports.readHistory?.().catch(() => []) ?? [];
  let governance: LiveGovernanceInfo | null = null;
  if (ports.readGovernance) {
    try { governance = await ports.readGovernance(); }
    catch (e) { errors.governance = msg(e); }
  }
  return {
    ports,
    docs: demoDocs.map((d) => ({ ...d })),
    obligations: [],
    plans: new Map(),
    provenance: new Map(),
    readerModel: ports.mode === 'mock' ? 'mock' : (ports.llms?.reader.id ?? 'unknown'),
    execs: new Map(),
    tokens: new Map(),
    nextToken: 42,
    audit: initialAudit,
    policies: { reader: null, challenger: null, planner: null },
    ensTx: {},
    market: null,
    governance,
    lastMarketRefreshMs: 0,
    errors,
    docSeq: 0,
    updatedAt: new Date().toISOString(),
  };
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Serialises every mutation so concurrent requests can't interleave a run. */
async function locked<T>(fn: (s: Store) => Promise<T>): Promise<T> {
  const prev = g.__ballastLock ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(async () => fn(await getStore()));
  g.__ballastLock = next.catch(() => undefined);
  return next;
}

async function getStore(): Promise<Store> {
  if (!g.__ballast) {
    g.__ballast = (async () => {
      const s = await freshStore();
      if (!s.errors.live) await run(s);
      return s;
    })();
  }
  return g.__ballast;
}

function today(s: Store): string {
  // Mock mode replays the shared demo story, which is set on 2026-12-05.
  return s.ports.mode === 'mock' ? '2026-12-05' : new Date().toISOString().slice(0, 10);
}

async function publish(s: Store, m: AuditMessage): Promise<HcsReceipt> {
  const receipt = await s.ports.auditLog.publish(m);
  if (!s.audit.some((x) => x.receipt.sequence === receipt.sequence && x.receipt.topicId === receipt.topicId)) {
    s.audit.push({ msg: m, receipt });
  }
  return receipt;
}

function isLive(e: ExecRecord | undefined) {
  return !!e && (e.state.s === 'scheduled' || e.state.s === 'awaiting_signature' || e.state.s === 'executed');
}

/**
 * A bill's identity across re-reads. The reader's obligation ids are chosen by the model and can change
 * between runs ("obl-sh-88" → "obl-inv-sh-88"), so the paid/pending guard must not rely on them.
 * Key: the invoice-like documents it was read from, plus the amount.
 */
export function billKey(o: Obligation, docs: SourceDoc[]): string {
  const kind = new Map(docs.map((d) => [d.id, d.kind]));
  const all = [...new Set(o.evidence.map((e) => e.sourceId))];
  const bills = all.filter((id) => kind.get(id) !== 'chat' && kind.get(id) !== 'confirmation');
  return `${(bills.length ? bills : all).sort().join(',')}|${o.amountUsd}`;
}

/**
 * After a re-read, move every executed or still-live swap onto the bill's new id, so the bill is never
 * decided (or paid) a second time. Returns how many records moved.
 */
export function carryOverExecutions(
  prev: Obligation[],
  next: Obligation[],
  docs: SourceDoc[],
  maps: Pick<Store, 'execs' | 'plans' | 'provenance' | 'tokens'>,
): number {
  const byKey = new Map<string, Obligation>();
  for (const p of prev) {
    const ex = maps.execs.get(p.id);
    if (ex && isLive(ex)) byKey.set(billKey(p, docs), p);
  }
  let moved = 0;
  for (const o of next) {
    const old = byKey.get(billKey(o, docs));
    if (!old || old.id === o.id || maps.execs.has(o.id)) continue;
    const ex = maps.execs.get(old.id)!;
    maps.execs.set(o.id, ex);
    const plan = maps.plans.get(old.id);
    if (plan) maps.plans.set(o.id, plan);
    const prov = maps.provenance.get(old.id);
    if (prov) maps.provenance.set(o.id, prov);
    const tok = maps.tokens.get(old.id);
    if (tok !== undefined) maps.tokens.set(o.id, tok);
    if (ex.state.s === 'executed') o.status = 'paid';
    moved++;
  }
  return moved;
}

async function loadPolicies(s: Store) {
  try {
    for (const r of ROLES) s.policies[r] = await s.ports.policies.get(r);
    s.errors.ens = null;
  } catch (e) {
    s.errors.ens = `ENS policy read failed: ${msg(e)}`;
  }
}

/** Full pipeline. Caller holds the lock. */
async function run(s: Store): Promise<void> {
  const day = today(s);
  const limits = readLimits();
  await loadPolicies(s);

  try {
    s.market = await s.ports.priceFeed.snapshot();
    s.lastMarketRefreshMs = Date.now();
    s.errors.rpc = null;
  } catch (e) {
    s.market = null;
    s.errors.rpc = msg(e);
  }

  const before = s.obligations;
  if (s.policies.reader?.status !== 'active') {
    s.errors.agents = 'reader.ballast.eth is not active, so no documents were read. The queue shows the last read.';
  } else {
    try {
      s.obligations = await s.ports.reader.read(s.docs, day);
      carryOverExecutions(before, s.obligations, s.docs, s);
      s.readerModel = s.ports.mode === 'mock' ? 'mock' : (s.ports.llms?.reader.id ?? 'unknown');
      s.errors.agents = null;
    } catch (e) {
      s.errors.agents = `Reader failed: ${msg(e)}`;
    }
  }

  for (const o of s.obligations) {
    if (!s.tokens.has(o.id)) s.tokens.set(o.id, s.nextToken++);
    const ex = s.execs.get(o.id);
    if (ex?.locked && isLive(ex)) continue;

    const m = s.market;
    if (!m) {
      if (!ex || ex.state.s !== 'executed') {
        s.execs.set(o.id, { state: { s: 'none', reason: 'No market data (RPC error). Nothing was decided.' }, decisionHcs: null, signedBy: null, resultHcs: null, locked: false });
        s.plans.delete(o.id);
      }
      continue;
    }

    let decision: Decision;
    let plannerModel: string;
    let challengerModel: string;
    try {
      const plan = await s.ports.planner.plan(o, m, day);
      plannerModel = s.ports.mode === 'mock' ? 'mock' : (s.ports.llms?.planner.id ?? 'unknown');
      const challenger = s.policies.challenger;
      const challenge: Challenge = challenger?.status === 'active'
        ? await s.ports.challenger.challenge(o, plan, m, s.docs)
        : { veto: plan.verdict === 'convert', objections: ['challenger.ballast.eth is not active, so no second check ran. Convert is blocked until it is rehired.'] };
      const wasSkipped = plan.verdict !== 'convert' && challenge.objections[0]?.startsWith('not challenged:');
      challengerModel = s.ports.mode === 'mock'
        ? 'mock'
        : challenger?.status === 'active'
          ? (wasSkipped ? 'skipped' : (s.ports.llms?.challenger.id ?? 'unknown'))
          : 'revoked';
      decision = decide({ obligation: o, plan, challenge, market: m, policy: s.policies.planner, limits, now: new Date() });
    } catch (e) {
      s.errors.agents = `Planning failed for ${o.payee}: ${msg(e)}`;
      continue;
    }

    // Same outcome as the already-logged decision → keep it, don't spam the audit topic.
    const prev = s.plans.get(o.id);
    if (prev && ex?.decisionHcs && prev.finalVerdict === decision.finalVerdict && decision.finalVerdict !== 'convert'
      && [...prev.calc!.violations].sort().join() === [...decision.calc!.violations].sort().join()
      && ex.state.s !== 'rejected' && ex.state.s !== 'expired' && ex.state.s !== 'failed') {
      continue;
    }

    s.plans.set(o.id, decision);
    s.provenance.set(o.id, { reader: s.readerModel, planner: plannerModel, challenger: challengerModel });
    let hcs: HcsReceipt;
    try {
      hcs = await publish(s, { type: 'decision', decisionId: decision.id, hash: decision.hash, verdict: decision.finalVerdict, obligationId: o.id });
    } catch (e) {
      s.execs.set(o.id, { state: { s: 'failed', reason: `Decision hash could not be logged to HCS (${msg(e)}). Nothing was scheduled.` }, decisionHcs: null, signedBy: null, resultHcs: null, locked: false });
      continue;
    }
    const rec: ExecRecord = { state: { s: 'logged', hcs }, decisionHcs: hcs, signedBy: null, resultHcs: null, locked: false };
    // Keep a visible "rejected" outcome of an earlier schedule while the new decision is not a convert.
    if (ex?.state.s === 'rejected' && decision.finalVerdict !== 'convert') rec.state = ex.state;
    s.execs.set(o.id, rec);

    if (decision.finalVerdict === 'convert' && decision.calc) {
      try {
        const sched = await s.ports.scheduler.schedule({
          decisionId: decision.id,
          tinybarsIn: decision.calc.tinybarsIn,
          minUsdcOutUnits: decision.calc.minUsdcOutUnits,
          deadline: Math.floor((Date.now() + SCHEDULE_TTL_MS) / 1000),
          memo: `ballast ${decision.hash.slice(0, 16)}`,
        });
        s.ports.scheduler.attachHcs?.(sched.scheduleId, hcs);
        rec.state = { s: 'scheduled', hcs, scheduleId: sched.scheduleId, expiresAt: sched.expiresAt };
        rec.locked = true;
        await publish(s, { type: 'scheduled', decisionId: decision.id, scheduleId: sched.scheduleId }).catch((e) => {
          s.errors.rpc = `Schedule created but its HCS note failed: ${msg(e)}`;
        });
      } catch (e) {
        rec.state = { s: 'failed', reason: `Scheduling the swap failed: ${msg(e)}` };
      }
    }
  }
  s.updatedAt = new Date().toISOString();
}

/** Poll schedules that are waiting on the human key. Caller holds the lock. */
async function refresh(s: Store): Promise<void> {
  let executedAny = false;
  for (const [oid, rec] of s.execs) {
    const st = rec.state;
    if (st.s !== 'scheduled' && st.s !== 'awaiting_signature') continue;
    const decision = s.plans.get(oid);
    if (!decision) continue;
    if (st.expiresAt && Date.parse(st.expiresAt) < Date.now() && !rec.signedBy) {
      rec.state = { s: 'expired', scheduleId: st.scheduleId };
      rec.locked = false;
      rec.resultHcs = await publish(s, { type: 'result', decisionId: decision.id, scheduleId: st.scheduleId, txId: '', status: 'expired' }).catch(() => null);
      continue;
    }
    let next: ExecState;
    try {
      next = await s.ports.scheduler.status(st.scheduleId);
    } catch (e) {
      s.errors.rpc = `Schedule status unavailable: ${msg(e)}`;
      continue;
    }
    if (next.s === 'awaiting_signature' || next.s === 'scheduled') {
      rec.state = { s: 'awaiting_signature', hcs: rec.decisionHcs!, scheduleId: st.scheduleId, expiresAt: st.expiresAt || next.expiresAt };
    } else if (next.s === 'executed') {
      rec.resultHcs = await publish(s, { type: 'result', decisionId: decision.id, scheduleId: st.scheduleId, txId: next.txId, status: 'executed' }).catch(() => null);
      rec.state = { ...next, hcs: rec.decisionHcs!, ...(rec.resultHcs ? { resultHcs: rec.resultHcs } : {}) };
      const o = s.obligations.find((x) => x.id === oid);
      if (o) o.status = 'paid';
      if (s.ports.demo && decision.calc) s.ports.demo.settle(decision.calc.hbarToSwap, Number(next.usdcOut) / 1e6);
      executedAny = true;
    } else if (next.s === 'failed' || next.s === 'expired') {
      rec.state = next;
      rec.locked = false;
      rec.resultHcs = await publish(s, { type: 'result', decisionId: decision.id, scheduleId: st.scheduleId, txId: next.s === 'failed' ? next.txId ?? '' : '', status: next.s }).catch(() => null);
    }
  }
  if (executedAny) {
    try {
      s.market = await s.ports.priceFeed.snapshot();
      s.lastMarketRefreshMs = Date.now();
    } catch {
      // Keep the previous s.market if re-reading fails; the swap still happened.
    }
  }
}

// ---------------------------------------------------------------- public API

export type ActionResult = { ok: true } | { ok: false; error: string };

export async function readStore(): Promise<Store> {
  return locked(async (s) => {
    await refresh(s);
    if (s.market && s.lastMarketRefreshMs > 0 && Date.now() - s.lastMarketRefreshMs > 30_000) {
      try {
        s.market = await s.ports.priceFeed.snapshot();
        s.lastMarketRefreshMs = Date.now();
        s.errors.rpc = null;
      } catch {
        // Keep previous snapshot on background TTL refresh error.
      }
    }
    return s;
  });
}

export async function refreshMarket(): Promise<ActionResult> {
  return locked(async (s) => {
    await refresh(s);
    try {
      s.market = await s.ports.priceFeed.snapshot();
      s.lastMarketRefreshMs = Date.now();
      s.errors.rpc = null;
    } catch (e) {
      s.errors.rpc = msg(e);
      return { ok: false, error: `Market refresh failed: ${msg(e)}` };
    }
    if (s.ports.readGovernance) {
      try { s.governance = await s.ports.readGovernance(); s.errors.governance = null; }
      catch (e) { s.errors.governance = msg(e); }
    }
    s.updatedAt = new Date().toISOString();
    return { ok: true };
  });
}

export async function confirmObligation(obligationId: string, answer: string): Promise<ActionResult> {
  return locked(async (s) => {
    const o = s.obligations.find((x) => x.id === obligationId);
    if (!o) return { ok: false, error: 'Obligation not found.' };
    s.docSeq += 1;
    s.docs.push({
      id: `conf-${s.docSeq}`,
      kind: 'confirmation',
      from: 'treasury-operator@team.local',
      receivedAt: new Date().toISOString(),
      text: `Confirmation for ${o.payee} (${o.id}): approved and confirmed (${answer.trim() || 'confirmed by operator'}).`,
    });
    await run(s);
    return { ok: true };
  });
}

export async function addDoc(input: { kind: SourceDoc['kind']; from: string; text: string }): Promise<ActionResult> {
  return locked(async (s) => {
    s.docSeq += 1;
    s.docs.push({ id: `doc-${s.docSeq}`, kind: input.kind, from: input.from, text: input.text, receivedAt: new Date().toISOString() });
    await run(s);
    return { ok: true };
  });
}

export async function injectAuditConfirmation(): Promise<ActionResult> {
  return locked(async (s) => {
    if (s.docs.some((d) => d.id === auditConfirmation.id)) return { ok: false, error: 'The audit confirmation is already in the inbox.' };
    s.docs.push({ ...auditConfirmation });
    await run(s);
    return { ok: true };
  });
}

export async function setAgent(role: AgentRole, hire: boolean): Promise<ActionResult> {
  return locked(async (s) => {
    try {
      const current = s.policies[role] ?? demoPolicies.find((p) => p.role === role)!;
      const tx = hire
        ? await s.ports.policies.set({ ...demoPolicies.find((p) => p.role === role)!, ...current, status: 'active', updatedAt: new Date().toISOString() })
        : await s.ports.policies.revoke(role);
      s.ensTx[role] = tx;
      s.errors.ens = null;
      await publish(s, { type: 'policy', ens: current.ens, status: hire ? 'active' : 'revoked' }).catch(() => null);
    } catch (e) {
      return { ok: false, error: `ENS write failed: ${msg(e)}` };
    }
    if (!hire && role === 'planner') {
      // Executor refuses anything the revoked planner produced that is not executed yet, and cancels pending schedules.
      for (const rec of s.execs.values()) {
        if (rec.state.s === 'scheduled' || rec.state.s === 'awaiting_signature') {
          await s.ports.scheduler.cancel?.(rec.state.scheduleId).catch(() => null);
          rec.state = { s: 'rejected', reason: 'planner.ballast.eth was revoked before the swap was signed. Pending schedule cancelled; the executor refuses.' };
          rec.locked = false;
        }
      }
    }
    await run(s);
    return { ok: true };
  });
}

/** Mock mode: the demo treasury key co-signs. Live mode signs in the wallet instead. */
export async function demoSign(obligationId: string): Promise<ActionResult> {
  return locked(async (s) => {
    if (!s.ports.demo) return { ok: false, error: 'Demo signing is only available in mock mode. Sign with HashPack.' };
    const rec = s.execs.get(obligationId);
    if (!rec || (rec.state.s !== 'scheduled' && rec.state.s !== 'awaiting_signature')) return { ok: false, error: 'Nothing is waiting for a signature.' };
    if (s.policies.planner?.status !== 'active') return { ok: false, error: 'The planner is revoked; the executor refuses this plan.' };
    s.ports.demo.sign(rec.state.scheduleId);
    rec.signedBy = { account: s.ports.treasuryId ?? 'demo', txId: null };
    await refresh(s);
    return { ok: true };
  });
}

/** Live mode: builds an unsigned ScheduleSign tx (base64) for HashPack to sign. */
export type PrepareSignResult =
  | { ok: true; txBase64: string; scheduleId: string }
  | { ok: false; error: string };

export async function prepareScheduleSign(obligationId: string): Promise<PrepareSignResult> {
  return locked(async (s) => {
    if (s.ports.mode !== 'live' || !s.ports.buildScheduleSignBase64) {
      return { ok: false, error: 'Unsigned ScheduleSign builder is only available in live mode.' };
    }
    const rec = s.execs.get(obligationId);
    if (!rec || (rec.state.s !== 'scheduled' && rec.state.s !== 'awaiting_signature')) {
      return { ok: false, error: 'Nothing is waiting for a signature.' };
    }
    if (s.policies.planner?.status !== 'active') {
      return { ok: false, error: 'The planner is revoked; the executor refuses this plan.' };
    }
    return {
      ok: true,
      txBase64: s.ports.buildScheduleSignBase64(rec.state.scheduleId),
      scheduleId: rec.state.scheduleId,
    };
  });
}

/** Live mode (optional): server-side demo treasury key signer when BALLAST_DEMO_SIGNER=1. */
export async function demoTreasurySign(obligationId: string): Promise<ActionResult> {
  if (process.env.BALLAST_DEMO_SIGNER !== '1') {
    return { ok: false, error: 'Demo treasury signer is disabled (set BALLAST_DEMO_SIGNER=1).' };
  }
  return locked(async (s) => {
    if (s.ports.mode !== 'live' || !s.ports.demoTreasurySign) {
      return { ok: false, error: 'Demo treasury signer is only available in live mode when BALLAST_DEMO_SIGNER=1.' };
    }
    const rec = s.execs.get(obligationId);
    if (!rec || (rec.state.s !== 'scheduled' && rec.state.s !== 'awaiting_signature')) {
      return { ok: false, error: 'Nothing is waiting for a signature.' };
    }
    if (s.policies.planner?.status !== 'active') {
      return { ok: false, error: 'The planner is revoked; the executor refuses this plan.' };
    }
    try {
      const { account, txId } = await s.ports.demoTreasurySign(rec.state.scheduleId);
      rec.signedBy = { account, txId };
      await refresh(s);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: `Demo treasury signing failed: ${msg(e)}` };
    }
  });
}

/** Live mode: the browser reports the ScheduleSign tx it submitted through the wallet. */
export async function recordSignature(obligationId: string, account: string, txId: string): Promise<ActionResult> {
  return locked(async (s) => {
    const rec = s.execs.get(obligationId);
    if (!rec || (rec.state.s !== 'scheduled' && rec.state.s !== 'awaiting_signature')) return { ok: false, error: 'Nothing is waiting for a signature.' };
    if (s.ports.treasuryId && account !== s.ports.treasuryId) return { ok: false, error: `Signed by ${account}, but the treasury is ${s.ports.treasuryId}.` };
    rec.signedBy = { account, txId };
    await refresh(s);
    return { ok: true };
  });
}

export async function setFault(name: 'staleOracle' | 'rpcError', on: boolean): Promise<ActionResult> {
  return locked(async (s) => {
    if (!s.ports.demo) return { ok: false, error: 'Fault injection is mock-only.' };
    s.ports.demo.faults[name] = on;
    await run(s);
    return { ok: true };
  });
}

export async function expireSchedule(obligationId: string): Promise<ActionResult> {
  return locked(async (s) => {
    if (!s.ports.demo) return { ok: false, error: 'Mock-only.' };
    const rec = s.execs.get(obligationId);
    if (!rec || (rec.state.s !== 'scheduled' && rec.state.s !== 'awaiting_signature')) return { ok: false, error: 'No open schedule.' };
    rec.state = { ...rec.state, expiresAt: new Date(Date.now() - 1000).toISOString() };
    await refresh(s);
    return { ok: true };
  });
}

/** Clears in-memory state only. In live mode nothing on chain is touched. */
export async function reset(): Promise<ActionResult> {
  return locked(async () => {
    const s = await freshStore();
    if (!s.errors.live) await run(s);
    g.__ballast = Promise.resolve(s);
    return { ok: true };
  });
}

export { daysUntil, today };
