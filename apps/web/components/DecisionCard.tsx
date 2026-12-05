'use client';
import { useEffect, useState } from 'react';
import type { LinkRef, Mode, ObligationView } from '@/lib/view';
import { CardArt } from './art';
import type { WalletState } from './useWallet';

export type SignState =
  | { s: 'idle' }
  | { s: 'signing' }
  | { s: 'submitted'; txId: string | null }
  | { s: 'rejected'; message: string }
  | { s: 'failed'; message: string };

type StepState = 'done' | 'now' | 'idle' | 'fail';
interface Step { title: string; state: StepState; note: LinkRef | string | null }

const fmtUsd = (n: number) => `$${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
const fmtHbar = (n: number) => `${n.toLocaleString('en-US', { maximumFractionDigits: 1 })} ℏ`;
const fmtDate = (d: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return 'date unclear';
  const date = new Date(`${d}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== d) return 'date unclear';
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
};

export function dueLabel(o: ObligationView) {
  if (fmtDate(o.dueDate) === 'date unclear') return 'date unclear';
  if (o.daysLeft === 0) return 'today';
  if (o.daysLeft !== null && o.daysLeft < 0) return `${-o.daysLeft}d overdue`;
  return fmtDate(o.dueDate);
}

function Note({ n }: { n: LinkRef | string | null }) {
  if (!n) return null;
  if (typeof n === 'string') return <small>{n}</small>;
  return <small>{n.href ? <a href={n.href} target="_blank" rel="noreferrer">{n.label}<span className="vh"> (opens HashScan)</span></a> : n.label}</small>;
}

function minutesLeft(iso: string | null, nowMs: number | null) {
  if (!iso || nowMs === null) return null;
  const m = Math.round((Date.parse(iso) - nowMs) / 60_000);
  return m > 0 ? `expires in ${m} min` : 'expiring';
}

function steps(o: ObligationView, sign: SignState, nowMs: number | null): Step[] {
  const e = o.exec;
  const convert = o.verdict === 'convert';
  const signedOrExec = !!e.signedBy || e.phase === 'executed';
  const s1: Step = { title: 'Decision hashed to HCS', state: e.decisionHcs ? 'done' : e.phase === 'failed' ? 'fail' : 'idle', note: e.decisionHcs ?? (e.phase === 'failed' ? 'not logged' : null) };
  const s2: Step = { title: 'Swap scheduled on SaucerSwap', state: e.schedule ? 'done' : e.phase === 'failed' && e.decisionHcs && convert ? 'fail' : 'idle', note: e.schedule };
  let s3: Step = { title: 'Your signature', state: 'idle', note: null };
  if (signedOrExec) s3 = { ...s3, state: 'done', note: e.signedBy ?? 'signed' };
  else if (e.phase === 'rejected') s3 = { ...s3, state: 'fail', note: 'refused by executor' };
  else if (e.phase === 'expired') s3 = { ...s3, state: 'fail', note: 'expired unsigned' };
  else if (e.phase === 'scheduled' || e.phase === 'awaiting_signature') {
    const exp = minutesLeft(e.expiresAt, nowMs);
    const n = sign.s === 'signing' ? 'confirm in wallet…' : sign.s === 'rejected' ? 'you rejected it; sign again when ready' : sign.s === 'failed' ? 'signing failed' : exp ? `waiting · ${exp}` : 'waiting';
    s3 = { ...s3, state: sign.s === 'failed' || sign.s === 'rejected' ? 'fail' : 'now', note: n };
  }
  let s4: Step = { title: 'Swap executed', state: 'idle', note: null };
  if (e.phase === 'executed') s4 = { ...s4, state: 'done', note: e.swapTx };
  else if (e.phase === 'failed' && e.schedule) s4 = { ...s4, state: 'fail', note: 'reverted' };
  else if (e.signedBy || sign.s === 'submitted') s4 = { ...s4, state: 'now', note: 'submitted · waiting for consensus' };
  const s5: Step = { title: 'Result logged to HCS', state: e.resultHcs ? 'done' : 'idle', note: e.resultHcs };
  return [s1, s2, s3, s4, s5];
}

function statusLine(o: ObligationView): string | null {
  const e = o.exec;
  if (e.phase === 'none') return e.reason;
  if (e.phase === 'failed') return `Failed: ${e.reason}`;
  if (e.phase === 'rejected') return e.reason;
  if (e.phase === 'expired') return e.reason;
  if (e.phase === 'executed') {
    const usdc = e.usdcOut ? `${(Number(e.usdcOut) / 1e6).toLocaleString('en-US', { maximumFractionDigits: 6 })} USDC received; ` : '';
    return `Done. ${usdc}the bill can be paid.`;
  }
  if (o.verdict === 'ask') return `Nothing is scheduled. Waiting on your answer: ${o.askQuestion ?? 'see reasons.'}`;
  if (o.verdict === 'wait') return `Nothing is scheduled. Re-check${o.recheckBy ? ` by ${fmtDate(o.recheckBy)}` : ' daily'}.`;
  if (o.verdict === 'refuse') return 'Refused. Nothing will be scheduled.';
  return null;
}

export function DecisionCard(props: {
  o: ObligationView | null;
  mode: Mode;
  wallet: WalletState;
  sign: SignState;
  pending: boolean;
  canInjectAudit: boolean;
  demoSignerEnabled?: boolean;
  onInjectAudit: () => void;
  onConfirmAsk?: (answer: string) => void;
  onConnect: () => void;
  onSign: () => void;
  onDemoTreasurySign?: () => void;
  onExpire: () => void;
}) {
  const { o, mode, wallet, sign, pending } = props;
  const [nowMs, setNowMs] = useState<number | null>(null);
  const [answer, setAnswer] = useState('');
  const [hashCheck, setHashCheck] = useState<{ id: string; ok: boolean; computed: string } | null>(null);
  useEffect(() => {
    setNowMs(Date.now());
    const t = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => { setHashCheck(null); setAnswer(''); }, [o?.decision?.id]);

  if (!o) {
    return (
      <section className="box dec" aria-label="Decision">
        <div className="in"><h2 style={{ margin: 0 }}>No obligation selected</h2><p className="sub">Add a bill in the inbox below, or pick a card from the queue.</p></div>
      </section>
    );
  }
  const e = o.exec;
  const signable = (e.phase === 'scheduled' || e.phase === 'awaiting_signature') && !e.signedBy;
  const st = steps(o, sign, nowMs);
  const line = statusLine(o);
  const verdict = o.verdict ?? 'none';
  const paid = o.status === 'paid';

  const verifyHash = async () => {
    if (!o.decision?.canonicalJson || !globalThis.crypto?.subtle) return;
    const bytes = new TextEncoder().encode(o.decision.canonicalJson);
    const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
    const computed = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
    setHashCheck({ id: o.decision.id, ok: computed === o.decision.hash, computed });
  };

  let primary: { label: string; onClick: () => void; disabled: boolean } | null = null;
  if (signable) {
    if (mode === 'mock' && wallet.s === 'connected') primary = { label: sign.s === 'signing' ? 'Signing…' : 'Sign (demo key)', onClick: props.onSign, disabled: pending || sign.s === 'signing' };
    else if (wallet.s === 'connected') primary = { label: sign.s === 'signing' ? 'Confirm in HashPack…' : 'Sign with HashPack', onClick: props.onSign, disabled: pending || sign.s === 'signing' };
    else if (wallet.s === 'connecting') primary = { label: 'Connecting wallet…', onClick: () => undefined, disabled: true };
    else if (wallet.s === 'wrong_network') primary = { label: 'Switch wallet to testnet', onClick: () => undefined, disabled: true };
    else if (wallet.s === 'wrong_account') primary = { label: `Connect ${wallet.expected}`, onClick: props.onConnect, disabled: false };
    else if (wallet.s === 'unavailable') primary = { label: 'Wallet unavailable', onClick: () => undefined, disabled: true };
    else primary = { label: mode === 'mock' ? 'Connect demo wallet to sign' : 'Connect HashPack to sign', onClick: props.onConnect, disabled: false };
  }

  return (
    <section className="box dec" aria-labelledby="dec-h">
      <CardArt seed={o.seed} verdict={o.verdict} w={360} h={120} />
      <div className="in">
        <div className="row">
          <span className="tid">#{o.token} · {o.source}</span>
          <span className={`v ${paid ? 'paid' : verdict}`}>{paid ? 'Converted' : o.verdict ?? 'Undecided'}</span>
        </div>
        <h2 id="dec-h" style={{ margin: 0 }}>{o.payee}</h2>
        <div className="traits">
          <div className="trait"><span>Amount</span><b>{fmtUsd(o.amountUsd)} USDC</b></div>
          <div className="trait"><span>Due</span><b>{dueLabel(o)}</b></div>
          <div className="trait"><span>Pay in</span><b>{o.verdict === 'convert' && o.calc ? fmtHbar(o.calc.hbarToSwap) : '—'}</b></div>
        </div>
        {o.quote && <p className="quote">“{o.quote}”</p>}
        {((o.conditions?.length ?? 0) > 0 || (o.flags?.length ?? 0) > 0) && (
          <div className="row" style={{ justifyContent: 'start', gap: 6 }}>
            {o.conditions?.map((c, i) => (
              <span key={i} className="pill" style={{ fontSize: 12, padding: '3px 10px' }}>
                {c.met === true ? '✓' : c.met === false ? '✕' : '?'} {c.description}
              </span>
            ))}
            {o.flags?.map((f) => (
              <span key={f} className="pill" style={{ fontSize: 12, padding: '3px 10px', borderColor: 'var(--tom)' }}>
                flag: {f}
              </span>
            ))}
          </div>
        )}
        {o.reasons.length > 0 && (
          <div>
            <p className="sub" style={{ fontWeight: 700, marginBottom: 6 }}>Council debate (Reader → Planner → Challenger → Code)</p>
            <ul className="why">
              {o.reasons.map((r, i) => <li key={i} className={r.label === 'Final' ? 'final' : undefined}><b>{r.label}</b><span>{r.text}</span></li>)}
            </ul>
          </div>
        )}
        {(o.evidence?.length ?? 0) > 0 && (
          <details>
            <summary>Verbatim evidence ({o.evidence!.length})</summary>
            <ul className="why" style={{ marginTop: 8 }}>
              {o.evidence!.map((ev, i) => <li key={i}><b>{ev.sourceId}</b><span>“{ev.quote}”</span></li>)}
            </ul>
          </details>
        )}
        {o.provenance && (
          <p className="sub provenance" style={{ fontSize: 12 }}>
            {o.provenance.reader === 'mock' && o.provenance.planner === 'mock' && o.provenance.challenger === 'mock'
              ? 'Models: mock'
              : `Models: reader ${o.provenance.reader} · planner ${o.provenance.planner} · challenger ${o.provenance.challenger}`}
          </p>
        )}
        {o.verdict === 'convert' && o.calc && o.decision && (
          <p className="price">
            Decided at Chainlink ${o.decision.oracle.toFixed(4)} per ℏ (≈ {fmtHbar(o.calc.hbarAtOracle)}). Swap sized from the testnet pool quote,
            ${o.decision.pool.toFixed(2)} per ℏ, because that pool is mispriced: {o.calc.tinybarsIn} tinybars in, at least {(Number(o.calc.minUsdcOutUnits) / 1e6).toLocaleString('en-US')} USDC out.
          </p>
        )}
        {line && <p className="sub note" role={e.phase === 'failed' || e.phase === 'rejected' ? 'alert' : undefined}>{line}</p>}
        <ol className="pipe" aria-label="Execution pipeline">
          {st.map((s, i) => (
            <li key={s.title} className={s.state}>
              <i aria-hidden="true">{s.state === 'done' ? '✓' : s.state === 'fail' ? '✕' : i + 1}</i>
              {s.title}<span className="vh"> — {s.state === 'now' ? 'in progress' : s.state === 'fail' ? 'failed' : s.state === 'done' ? 'done' : 'not started'}</span>
              <Note n={s.note} />
            </li>
          ))}
        </ol>
        {(sign.s === 'rejected' || sign.s === 'failed') && signable && <p className="err" role="alert">{sign.message}</p>}
        <div className="acts">
          {props.canInjectAudit && <button onClick={props.onInjectAudit} disabled={pending}>Audit confirmation arrives</button>}
          {o.verdict === 'ask' && !props.canInjectAudit && props.onConfirmAsk && (
            <div className="row" style={{ width: '100%', gap: 8 }}>
              <input
                value={answer}
                onChange={(ev) => setAnswer(ev.target.value)}
                placeholder="Confirm vendor or condition (e.g. Approved vendor)"
                aria-label="Answer question"
                style={{ flex: 1 }}
              />
              <button type="button" onClick={() => props.onConfirmAsk?.(answer)} disabled={pending}>Confirm &amp; re-run</button>
            </div>
          )}
          {primary ? <button className="go" onClick={primary.onClick} disabled={primary.disabled}>{primary.label}</button>
            : e.phase === 'executed' ? <button className="go" disabled>Signed</button> : null}
          {mode === 'live' && signable && props.demoSignerEnabled && props.onDemoTreasurySign && (
            <button type="button" className="demo-sign" onClick={props.onDemoTreasurySign} disabled={pending || sign.s === 'signing'}>
              Sign with demo treasury key (server)
            </button>
          )}
          {mode === 'mock' && signable && <button className="sm" onClick={props.onExpire} disabled={pending}>Let it expire</button>}
        </div>
        {o.decision && (
          <details>
            <summary>Decision record</summary>
            <p className="hash" style={{ marginTop: 8 }}>sha256 {o.decision.hash}<br />id {o.decision.id} · {o.decision.decidedAt.replace('T', ' ').slice(0, 19)} UTC</p>
            {o.calc && o.calc.violations.length > 0 && <p className="hash">violations: {o.calc.violations.join(', ')}</p>}
            {o.decision.canonicalJson && (
              <div style={{ marginTop: 8, display: 'grid', gap: 6 }}>
                <button type="button" className="sm" onClick={verifyHash} style={{ justifySelf: 'start' }}>Verify SHA-256 in browser</button>
                {hashCheck && hashCheck.id === o.decision.id && (
                  <p className="hash" style={{ color: hashCheck.ok ? 'var(--mint)' : 'var(--tom)' }}>
                    {hashCheck.ok ? `✓ Verified sha256 match (${hashCheck.computed.slice(0, 16)}…)` : `✕ Hash mismatch (${hashCheck.computed})`}
                  </p>
                )}
              </div>
            )}
          </details>
        )}
      </div>
    </section>
  );
}
