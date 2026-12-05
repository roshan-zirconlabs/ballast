import 'server-only';
import { canonicalJson, daysUntil, demoPolicies, type AgentRole, type Decision, type HcsReceipt, type Obligation } from '@ballast/core';
import { readBench } from './bench';
import { readLimits, readStore, today, type ExecRecord, type Store } from './engine';
import { violationText } from './labels';
import { ens, etherscan, hashscan } from './links';
import type { AuditView, CrewView, DeskView, ExecView, GovernanceView, LinkRef, ObligationView, ReasonLine } from './view';

const CREW: Record<AgentRole, { token: string; name: string; job: string; colour: string; seed: number }> = {
  reader: { token: '001', name: 'Reader', job: 'Turns bills and chats into obligations, quoting evidence.', colour: '#2b4bff', seed: 41 },
  challenger: { token: '002', name: 'Challenger', job: 'Attacks every plan and can veto it.', colour: '#ff5a36', seed: 97 },
  planner: { token: '003', name: 'Planner', job: 'Picks convert, wait, ask or refuse.', colour: '#ffd23f', seed: 213 },
};

function hcsLink(s: Store, r: HcsReceipt | null | undefined): LinkRef | null {
  if (!r) return null;
  const label = `topic ${r.topicId} · seq ${r.sequence}`;
  // HashScan has no per-message route; link to the transaction when real, else the topic.
  if (r.txId && /^0\.0\.\d+[@-]/.test(r.txId)) return { ...hashscan.tx(r.txId, label) };
  return hashscan.topic(s.ports.topicId ?? r.topicId, label);
}

function execView(s: Store, rec: ExecRecord | undefined): ExecView {
  const base: ExecView = { phase: 'none', reason: null, decisionHcs: null, schedule: null, expiresAt: null, signedBy: null, swapTx: null, usdcOut: null, resultHcs: null };
  if (!rec) return { ...base, reason: 'Not decided yet.' };
  base.decisionHcs = hcsLink(s, rec.decisionHcs);
  base.resultHcs = hcsLink(s, rec.resultHcs);
  if (rec.signedBy) base.signedBy = rec.signedBy.txId ? hashscan.tx(rec.signedBy.txId, `signed by ${rec.signedBy.account}`) : { label: `signed by ${rec.signedBy.account} (demo key)`, href: null };
  const st = rec.state;
  switch (st.s) {
    case 'none': return { ...base, phase: 'none', reason: st.reason };
    case 'logged': return { ...base, phase: 'logged' };
    case 'scheduled':
    case 'awaiting_signature':
      return { ...base, phase: st.s, schedule: hashscan.schedule(st.scheduleId, `schedule ${st.scheduleId}`), expiresAt: st.expiresAt || null };
    case 'executed':
      return { ...base, phase: 'executed', schedule: hashscan.schedule(st.scheduleId, `schedule ${st.scheduleId}`), swapTx: hashscan.tx(st.txId), usdcOut: st.usdcOut };
    case 'failed':
      return { ...base, phase: 'failed', reason: st.reason, schedule: st.scheduleId ? hashscan.schedule(st.scheduleId, `schedule ${st.scheduleId}`) : null, swapTx: st.txId ? hashscan.tx(st.txId) : null };
    case 'expired':
      return { ...base, phase: 'expired', reason: 'The schedule expired before the treasury key signed. Nothing moved.', schedule: hashscan.schedule(st.scheduleId, `schedule ${st.scheduleId}`) };
    case 'rejected':
      return { ...base, phase: 'rejected', reason: st.reason };
  }
}

function reasons(o: Obligation, d: Decision | undefined): ReasonLine[] {
  const out: ReasonLine[] = [];
  if (!d) return out;
  for (const r of d.plan.reasons) out.push({ label: 'Plan', text: r });
  for (const r of d.challenge.objections) out.push({ label: 'Challenger', text: r });
  if (!d.challenge.objections.length && d.plan.verdict === 'convert') out.push({ label: 'Challenger', text: 'No objection; no veto.' });
  const shown = new Set<string>();
  for (const v of d.calc?.violations ?? []) {
    if (v === 'condition_unmet' && d.plan.verdict === 'ask') continue; // already said by the planner
    const t = violationText(v);
    if (!shown.has(t)) { shown.add(t); out.push({ label: 'Code', text: t }); }
  }
  if (d.finalVerdict !== d.plan.verdict) {
    out.push({ label: 'Final', text: `Planner said ${d.plan.verdict}; code and checks made it ${d.finalVerdict}. An agent can only make the outcome more cautious.` });
  }
  void o;
  return out;
}

function quote(o: Obligation, s: Store): { quote: string | null; source: string } {
  const unmet = o.conditions.find((c) => c.met !== true);
  const met = o.conditions.find((c) => c.met === true);
  const ev = unmet?.evidence[0] ?? met?.evidence[met.evidence.length - 1] ?? o.evidence[0];
  const srcIds = [...new Set([...o.evidence, ...o.conditions.flatMap((c) => c.evidence)].map((e) => e.sourceId))];
  const source = srcIds.map((id) => {
    const d = s.docs.find((x) => x.id === id);
    return d ? `${d.kind} ${d.id}` : id;
  }).join(' + ');
  return { quote: ev?.quote ?? null, source };
}

function obligationView(s: Store, o: Obligation, day: string): ObligationView {
  const d = s.plans.get(o.id);
  const rec = s.execs.get(o.id);
  const token = s.tokens.get(o.id) ?? 0;
  const q = quote(o, s);
  const calc = d?.calc;
  const prov = s.provenance.get(o.id)
    ?? (d
      ? s.ports.mode === 'mock'
        ? { reader: 'mock', planner: 'mock', challenger: 'mock' }
        : { reader: s.readerModel, planner: s.ports.llms?.planner.id ?? 'unknown', challenger: s.ports.llms?.challenger.id ?? 'unknown' }
      : null);
  return {
    id: o.id,
    token: String(token).padStart(4, '0'),
    seed: token * 7 + o.payee.length,
    payee: o.payee,
    amountUsd: o.amountUsd,
    dueDate: o.dueDate,
    daysLeft: Number.isFinite(daysUntil(day, o.dueDate)) ? daysUntil(day, o.dueDate) : null,
    status: rec?.state.s === 'executed' ? 'paid' : o.status,
    source: q.source,
    quote: q.quote,
    verdict: d?.finalVerdict ?? null,
    planVerdict: d?.plan.verdict ?? null,
    reasons: reasons(o, d),
    provenance: prov,
    askQuestion: d?.plan.askQuestion ?? null,
    recheckBy: d?.plan.recheckBy ?? null,
    calc: calc ? {
      hbarAtOracle: calc.hbarAtOracle,
      hbarToSwap: calc.hbarToSwap,
      tinybarsIn: calc.tinybarsIn.toString(),
      minUsdcOutUnits: calc.minUsdcOutUnits.toString(),
      oracleAgeSec: calc.oracleAgeSec,
      violations: [...calc.violations],
    } : null,
    evidence: o.evidence.map((e) => ({ sourceId: e.sourceId, quote: e.quote })),
    conditions: o.conditions.map((c) => ({ description: c.description, met: c.met })),
    flags: [...o.flags],
    decision: d ? {
      id: d.id,
      hash: d.hash,
      decidedAt: d.decidedAt,
      oracle: d.market.oracleUsdPerHbar,
      pool: d.market.poolUsdPerHbar,
      canonicalJson: canonicalJson({
        id: d.id,
        obligationId: d.obligationId,
        finalVerdict: d.finalVerdict,
        plan: d.plan,
        challenge: d.challenge,
        calc: d.calc,
        market: d.market,
        policy: d.policy,
        decidedAt: d.decidedAt,
      }),
    } : null,
    exec: execView(s, rec),
  };
}

function crewView(s: Store): CrewView[] {
  return (['reader', 'challenger', 'planner'] as AgentRole[]).map((role) => {
    const p = s.policies[role];
    const fallback = demoPolicies.find((x) => x.role === role)!;
    const ensName = p?.ens ?? fallback.ens;
    const c = CREW[role];
    const limit = p?.maxUsdPerPlan ?? 0;
    const policy = !p ? 'Unknown (ENS unreadable)'
      : p.status !== 'active' ? 'Revoked'
        : role === 'reader' ? 'Read only'
          : role === 'challenger' ? 'Veto, no spend'
            : `≤ ${limit.toLocaleString('en-US')} USDC per plan`;
    const tx = s.ensTx[role];
    return {
      role, token: c.token, name: c.name, ens: ensName, ensLink: s.ports.ensConfigured ? ens.name(ensName) : null,
      uaid: s.ports.identities?.[role] ?? null, job: c.job, policy,
      status: p ? p.status : 'unknown',
      lastTx: tx ? ens.tx(tx, tx.length > 20 ? `${tx.slice(0, 10)}…` : tx) : null,
      colour: c.colour, seed: c.seed,
    };
  });
}

function auditView(s: Store): AuditView[] {
  return s.audit.slice(-14).reverse().map(({ msg: m, receipt }) => {
    const text = m.type === 'decision' ? `Decision ${m.verdict} · ${m.obligationId} · ${m.hash.slice(0, 12)}…`
      : m.type === 'scheduled' ? `Swap scheduled · ${m.scheduleId}`
        : m.type === 'result' ? `Result ${m.status} · ${m.scheduleId}`
          : m.type === 'policy' ? `Policy ${m.status} · ${m.ens}`
            : `Identity ${m.role} · ${m.uaid.slice(0, 24)}…`;
    return { seq: receipt.sequence, kind: m.type, text, at: receipt.consensusAt, link: hcsLink(s, receipt)! };
  });
}

export async function snapshot(): Promise<DeskView> {
  const [s, bench] = await Promise.all([readStore(), readBench()]);
  const day = today(s);
  const limits = readLimits();
  const m = s.market;
  const obs = s.obligations.map((o) => obligationView(s, o, day));
  const open = obs.filter((o) => o.status === 'open' && o.exec.phase !== 'executed');
  const owed14 = open.filter((o) => o.daysLeft !== null && o.daysLeft <= 14).reduce((a, o) => a + o.amountUsd, 0);
  const usd = m ? m.treasuryHbar * m.oracleUsdPerHbar : null;
  const oracleAgeSec = m ? Math.max(0, Math.floor((Date.now() - Date.parse(m.oracleUpdatedAt)) / 1000)) : 0;

  const bills = s.docs.filter((d) => d.kind !== 'chat' && d.kind !== 'confirmation').length;
  const asks = obs.filter((o) => o.verdict === 'ask').length;
  const sign = obs.filter((o) => o.exec.phase === 'awaiting_signature' || o.exec.phase === 'scheduled').length;
  const parts = [`${bills} bills read.`];
  if (asks) parts.push(`${asks === 1 ? 'One needs' : `${asks} need`} your answer.`);
  if (sign) parts.push(`${sign === 1 ? 'One swap waits' : `${sign} swaps wait`} for your signature.`);
  if (!asks && !sign) parts.push('Nothing needs you right now.');

  return {
    mode: s.ports.mode,
    today: day,
    network: 'testnet',
    treasuryAccount: hashscan.account(s.ports.treasuryId ?? 'unset'),
    topic: s.ports.topicId ? hashscan.topic(s.ports.topicId) : null,
    market: m ? {
      oracleUsdPerHbar: m.oracleUsdPerHbar, poolUsdPerHbar: m.poolUsdPerHbar, vol24hPct: m.vol24hPct,
      oracleAgeSec, stale: oracleAgeSec > limits.maxOracleAgeSec, treasuryHbar: m.treasuryHbar, treasuryUsdc: m.treasuryUsdc,
    } : null,
    stats: { hbar: m?.treasuryHbar ?? null, usdAtOracle: usd, owed14, coverage: usd !== null && owed14 > 0 ? usd / owed14 : null },
    minHbarReserve: limits.minHbarReserve,
    headline: parts.join(' '),
    obligations: obs,
    crew: crewView(s),
    docs: s.docs.map(({ id, kind, from, receivedAt, text }) => ({ id, kind, from, receivedAt, text })),
    hasAuditConfirmation: s.docs.some((d) => d.id === 'conf-na-final'),
    audit: auditView(s),
    errors: { ...s.errors },
    faults: s.ports.demo ? { ...s.ports.demo.faults } : { staleOracle: false, rpcError: false },
    bench,
    governance: s.governance ? ({
      account: etherscan.address(s.governance.account, `${s.governance.account.slice(0, 6)}…${s.governance.account.slice(-4)}`),
      gate: etherscan.address(s.governance.gate, `${s.governance.gate.slice(0, 6)}…${s.governance.gate.slice(-4)}`),
      owner: s.governance.owner,
      timelockHours: Math.round(s.governance.timelockSec / 3600),
      revokeOpen: s.governance.revokeOpen,
      setPolicyOpen: s.governance.setPolicyOpen,
      rawSetTextBlocked: s.governance.rawSetTextBlocked,
      pending: s.governance.pending,
    } satisfies GovernanceView) : null,
    wallet: { projectIdSet: !!process.env.NEXT_PUBLIC_WC_PROJECT_ID, treasuryId: s.ports.treasuryId },
    ensConfigured: s.ports.ensConfigured,
    demoSignerEnabled: s.ports.mode === 'live' && process.env.BALLAST_DEMO_SIGNER === '1' && !!s.ports.demoTreasurySign,
    updatedAt: s.updatedAt,
  };
}
