'use client';
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from 'react';
import type { AgentRole } from '@ballast/core';
import {
  addDocAction, demoSignAction, demoTreasurySignAction, expireAction, faultAction, injectAuditAction,
  prepareScheduleSignAction, recordSignatureAction, resetAction, setAgentAction, type ActionResponse,
} from '@/app/actions';
import type { DeskView, ObligationView } from '@/lib/view';
import { CardArt, Face, Logo } from './art';
import { DecisionCard, dueLabel, type SignState } from './DecisionCard';
import { isRejection, useWallet, type DemoWalletFlags, type WalletState } from './useWallet';

const fmtUsd = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;

function pickDefault(obs: ObligationView[]): string | null {
  return (obs.find((o) => o.exec.phase === 'awaiting_signature' || o.exec.phase === 'scheduled')
    ?? obs.find((o) => o.verdict === 'ask') ?? obs[0])?.id ?? null;
}

const needsPoll = (v: DeskView) => v.obligations.some((o) =>
  o.exec.phase === 'scheduled' || o.exec.phase === 'awaiting_signature');

export function Desk({ initial }: { initial: DeskView }) {
  const [view, setView] = useState(initial);
  const [sel, setSel] = useState<string | null>(() => pickDefault(initial.obligations));
  const [pending, startTransition] = useTransition();
  const [toast, setToast] = useState<string | null>(null);
  const [signs, setSigns] = useState<Record<string, SignState>>({});
  const [flags, setFlags] = useState<DemoWalletFlags>({ wrongNetwork: false, rejectNext: false });
  const wallet = useWallet(view.mode, view.wallet, flags);

  const apply = useCallback((r: ActionResponse) => {
    setView(r.view);
    setToast(r.ok ? null : r.error);
  }, []);
  const act = useCallback((fn: () => Promise<ActionResponse>) => {
    startTransition(async () => {
      try { apply(await fn()); } catch (e) { setToast(`Request failed: ${e instanceof Error ? e.message : String(e)}`); }
    });
  }, [apply]);

  // Poll while a schedule waits on the human key; stale-data marker if polling fails.
  const [stale, setStale] = useState(false);
  const polling = needsPoll(view);
  useEffect(() => {
    if (!polling) return;
    const t = setInterval(async () => {
      try {
        const r = await fetch('/api/state', { cache: 'no-store' });
        if (!r.ok) throw new Error(String(r.status));
        setView(await r.json());
        setStale(false);
      } catch { setStale(true); }
    }, 3000);
    return () => clearInterval(t);
  }, [polling]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 6000);
    return () => clearTimeout(t);
  }, [toast]);

  // Keep the selection valid when obligations change (reset, new docs).
  useEffect(() => {
    if (!sel || !view.obligations.some((o) => o.id === sel)) setSel(pickDefault(view.obligations));
  }, [view.obligations, sel]);

  const selected = useMemo(() => view.obligations.find((o) => o.id === sel) ?? null, [view.obligations, sel]);
  const signState = (sel && signs[sel]) || { s: 'idle' as const };

  const onSign = useCallback(async () => {
    if (!selected || !selected.exec.schedule) return;
    const id = selected.id;
    setSigns((m) => ({ ...m, [id]: { s: 'signing' } }));
    try {
      let txBase64: string | null = null;
      if (view.mode === 'live') {
        const prep = await prepareScheduleSignAction(id);
        if (!prep.ok) throw new Error(prep.error);
        txBase64 = prep.txBase64;
      }
      const { txId, account } = await wallet.signSchedule(txBase64);
      setSigns((m) => ({ ...m, [id]: { s: 'submitted', txId } }));
      act(() => (view.mode === 'mock' ? demoSignAction(id) : recordSignatureAction(id, account, txId!)));
      if (flags.rejectNext) setFlags((f) => ({ ...f, rejectNext: false }));
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setSigns((m) => ({ ...m, [id]: isRejection(e) ? { s: 'rejected', message: 'Signature rejected in the wallet. Nothing moved.' } : { s: 'failed', message } }));
      if (flags.rejectNext) setFlags((f) => ({ ...f, rejectNext: false }));
    }
  }, [selected, wallet, act, view.mode, flags.rejectNext]);

  const audit = view.obligations.find((o) => o.id === 'ob-na-311');
  const canInjectAudit = !view.hasAuditConfirmation && !!selected && selected.id === audit?.id;

  return (
    <>
      <Nav view={view} wallet={wallet.state} onConnect={wallet.connect} onDisconnect={wallet.disconnect} />
      <main className="band">
        <div className="wrap">
          <Banners view={view} stale={stale} />
          <div className="top">
            <div>
              <h1>Treasury desk</h1>
              <p className="sub" style={{ marginTop: 8 }} aria-live="polite">{view.headline}</p>
            </div>
            <div className="stats">
              <div className="box stat"><b>{view.stats.hbar !== null ? `${Math.round(view.stats.hbar).toLocaleString('en-US')} ℏ` : '—'}</b><span>{view.stats.usdAtOracle !== null ? `≈ ${fmtUsd(view.stats.usdAtOracle)} at oracle` : 'oracle unavailable'} · reserve {view.minHbarReserve.toLocaleString('en-US')} ℏ</span></div>
              <div className="box stat"><b>{fmtUsd(view.stats.owed14)}</b><span>owed next 14 days</span></div>
              <div className="box stat"><b>{view.stats.coverage !== null ? `${view.stats.coverage.toFixed(1)}×` : '—'}</b><span>covered</span></div>
            </div>
          </div>
          <div className="main">
            <section aria-labelledby="qh">
              <h2 id="qh">Obligation queue</h2>
              {view.obligations.length === 0 ? (
                <div className="box empty"><h3>No obligations</h3><p className="sub">Nothing in the inbox reads as a bill yet.</p></div>
              ) : (
                <div className="queue">
                  {view.obligations.map((o) => (
                    <button key={o.id} type="button" className={`box ob${o.id === sel ? ' sel' : ''}`} aria-pressed={o.id === sel}
                      onClick={() => setSel(o.id)} aria-label={`Obligation ${o.token}, ${o.payee}, ${o.verdict ?? 'undecided'}`}>
                      <CardArt seed={o.seed} verdict={o.verdict} w={240} h={120} />
                      <span className="meta">
                        <span className="row"><span className="tid">#{o.token}</span><Verdict o={o} /></span>
                        <span className="ob-title">{o.payee}</span>
                        <span className="row"><span className="amt">${o.amountUsd.toLocaleString('en-US')}</span><span className="sub">due {dueLabel(o)}</span></span>
                        {(o.exec.phase === 'awaiting_signature' || o.exec.phase === 'scheduled') && <span className="sub note">Awaiting your signature</span>}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </section>
            <DecisionCard
              o={selected} mode={view.mode} wallet={wallet.state} sign={signState} pending={pending}
              canInjectAudit={canInjectAudit}
              demoSignerEnabled={view.demoSignerEnabled}
              onInjectAudit={() => act(injectAuditAction)}
              onConnect={wallet.connect}
              onSign={onSign}
              onDemoTreasurySign={() => selected && act(() => demoTreasurySignAction(selected.id))}
              onExpire={() => selected && act(() => expireAction(selected.id))}
            />
          </div>
        </div>
      </main>

      <Inbox view={view} pending={pending} act={act} flags={flags} setFlags={(f) => { setFlags(f); if (f.wrongNetwork !== flags.wrongNetwork) void wallet.disconnect(); }} />
      <Crew view={view} pending={pending} onToggle={(role, hire) => act(() => setAgentAction(role, hire))} />

      {toast && <div className="banner bad toast" role="alert">{toast}</div>}
    </>
  );
}

function Verdict({ o }: { o: ObligationView }) {
  if (o.status === 'paid') return <span className="v paid">Paid</span>;
  return <span className={`v ${o.verdict ?? 'none'}`}>{o.verdict ?? 'Undecided'}</span>;
}

function Nav({ view, wallet, onConnect, onDisconnect }: { view: DeskView; wallet: WalletState; onConnect: () => void; onDisconnect: () => void }) {
  const net = view.errors.rpc ? { cls: 'bad', text: 'RPC error' } : view.market?.stale ? { cls: 'warn', text: 'Oracle stale' } : { cls: '', text: 'Hedera testnet' };
  return (
    <nav className="top-nav" aria-label="Status">
      <div className="logo"><Logo />Ballast</div>
      <div className="row" style={{ justifyContent: 'flex-end' }}>
        {view.mode === 'mock' && <span className="pill mode" title="Rule-based agents and in-memory ledger. Nothing touches a chain.">Mock mode</span>}
        <span className="pill"><span className={`dot ${net.cls}`} aria-hidden="true" />{net.text}</span>
        <WalletPill wallet={wallet} mode={view.mode} onConnect={onConnect} onDisconnect={onDisconnect} treasury={view.treasuryAccount.label} />
        <ThemeToggle />
      </div>
    </nav>
  );
}

function WalletPill({ wallet, mode, onConnect, onDisconnect, treasury }: { wallet: WalletState; mode: string; onConnect: () => void; onDisconnect: () => void; treasury: string }) {
  const name = mode === 'mock' ? 'demo wallet' : 'HashPack';
  switch (wallet.s) {
    case 'disconnected': return <button className="sm" onClick={onConnect}><span className="dot off" aria-hidden="true" style={{ display: 'inline-block', marginRight: 8 }} />Connect {name}</button>;
    case 'connecting': return <span className="pill" role="status"><span className="dot warn" aria-hidden="true" />Connecting…</span>;
    case 'connected': return <button className="sm" onClick={onDisconnect} title="Disconnect"><span className="dot" aria-hidden="true" style={{ display: 'inline-block', marginRight: 8 }} />{wallet.account} · treasury</button>;
    case 'wrong_network': return <button className="sm" onClick={onDisconnect} title="Disconnect"><span className="dot bad" aria-hidden="true" style={{ display: 'inline-block', marginRight: 8 }} />Wrong network: {wallet.network}</button>;
    case 'wrong_account': return <button className="sm" onClick={onDisconnect} title={`Treasury is ${treasury}`}><span className="dot bad" aria-hidden="true" style={{ display: 'inline-block', marginRight: 8 }} />{wallet.account} is not the treasury</button>;
    case 'unavailable': return <span className="pill" title={wallet.reason}><span className="dot off" aria-hidden="true" />Wallet unavailable</span>;
    case 'error': return <button className="sm" onClick={onConnect} title={wallet.message}><span className="dot bad" aria-hidden="true" style={{ display: 'inline-block', marginRight: 8 }} />Wallet error · retry</button>;
  }
}

function ThemeToggle() {
  const [theme, setTheme] = useState<'system' | 'light' | 'dark'>('system');
  useEffect(() => {
    const t = document.documentElement.dataset.theme;
    if (t === 'light' || t === 'dark') setTheme(t);
  }, []);
  const next = theme === 'system' ? 'light' : theme === 'light' ? 'dark' : 'system';
  return (
    <button className="sm" onClick={() => {
      if (next === 'system') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = next;
      try { if (next === 'system') localStorage.removeItem('ballast-theme'); else localStorage.setItem('ballast-theme', next); } catch { /* storage blocked */ }
      setTheme(next);
    }} aria-label={`Theme: ${theme}. Switch to ${next}.`}>
      {theme === 'system' ? 'Auto' : theme === 'light' ? 'Light' : 'Dark'}
    </button>
  );
}

function Banners({ view, stale }: { view: DeskView; stale: boolean }) {
  const b: { cls: string; title: string; text: string }[] = [];
  if (view.errors.live) b.push({ cls: 'bad', title: 'Live mode could not start.', text: view.errors.live });
  if (view.errors.rpc) b.push({ cls: 'bad', title: 'RPC error.', text: `${view.errors.rpc} No prices, so nothing new is decided or scheduled.` });
  if (view.market?.stale) b.push({ cls: 'warn', title: 'Oracle price is stale.', text: `Last Chainlink update ${Math.round(view.market.oracleAgeSec / 60)} min ago. Conversions are held until it updates.` });
  if (view.errors.agents) b.push({ cls: 'warn', title: 'Agents.', text: view.errors.agents });
  if (view.errors.ens) b.push({ cls: 'warn', title: 'ENS.', text: view.errors.ens });
  if (stale) b.push({ cls: 'warn', title: 'Stale view.', text: 'Could not refresh from the server; status shown may be out of date.' });
  if (!b.length) return null;
  return <div role="status">{b.map((x) => <p key={x.title} className={`banner ${x.cls}`}>{x.title} <span>{x.text}</span></p>)}</div>;
}

function Inbox({ view, pending, act, flags, setFlags }: {
  view: DeskView; pending: boolean; act: (fn: () => Promise<ActionResponse>) => void;
  flags: DemoWalletFlags; setFlags: (f: DemoWalletFlags) => void;
}) {
  const [kind, setKind] = useState('invoice');
  const [from, setFrom] = useState('');
  const [text, setText] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (text.trim().length < 5) { setErr('Paste at least a line of the invoice or chat.'); return; }
    if (!from.trim()) { setErr('Who is it from?'); return; }
    setErr(null);
    act(async () => {
      const r = await addDocAction({ kind, from, text });
      if (r.ok) { setText(''); setFrom(''); } else setErr(r.error);
      return r;
    });
  };
  const mock = view.mode === 'mock';
  return (
    <section className="band" style={{ borderTop: '3px solid var(--line)' }} aria-labelledby="inbox-h">
      <div className="wrap">
        <div className="row" style={{ marginBottom: 16 }}>
          <h2 id="inbox-h" style={{ margin: 0 }}>Inbox &amp; audit trail</h2>
          <p className="sub">What the Reader sees, and what was written to HCS.</p>
        </div>
        <div className="inbox">
          <div style={{ display: 'grid', gap: 18 }}>
            <ul className="docs" aria-label="Documents">
              {view.docs.map((d) => (
                <li key={d.id}>
                  <span className="row" style={{ justifyContent: 'start', gap: 10 }}><span className="kind">{d.kind}</span><span>{d.from}</span></span>
                  <span className="sub">{d.id} · {d.receivedAt.slice(0, 16).replace('T', ' ')}</span>
                </li>
              ))}
            </ul>
            <div className="acts">
              <button onClick={() => act(injectAuditAction)} disabled={pending || view.hasAuditConfirmation}>
                {view.hasAuditConfirmation ? 'Audit confirmation received' : 'Inject audit confirmation'}
              </button>
              <button onClick={() => { if (confirm('Reset the demo? This clears in-memory state only; nothing on chain changes.')) act(resetAction); }} disabled={pending}>Reset demo</button>
            </div>
            {mock && (
              <fieldset className="box form" style={{ margin: 0 }}>
                <legend className="vh">Simulate failures</legend>
                <b>Simulate failures (mock only)</b>
                <div className="faults">
                  <button className="sm" aria-pressed={view.faults.staleOracle} disabled={pending} onClick={() => act(() => faultAction('staleOracle', !view.faults.staleOracle))}>Stale oracle</button>
                  <button className="sm" aria-pressed={view.faults.rpcError} disabled={pending} onClick={() => act(() => faultAction('rpcError', !view.faults.rpcError))}>RPC error</button>
                  <button className="sm" aria-pressed={flags.wrongNetwork} onClick={() => setFlags({ ...flags, wrongNetwork: !flags.wrongNetwork })}>Wallet on mainnet</button>
                  <button className="sm" aria-pressed={flags.rejectNext} onClick={() => setFlags({ ...flags, rejectNext: !flags.rejectNext })}>Wallet rejects next signature</button>
                </div>
              </fieldset>
            )}
          </div>
          <div style={{ display: 'grid', gap: 18 }}>
            <form ref={formRef} className="box form" onSubmit={submit} aria-labelledby="add-h">
              <h3 id="add-h">Add a document</h3>
              <div className="field-row">
                <label>Type
                  <select value={kind} onChange={(e) => setKind(e.target.value)}>
                    <option value="invoice">Invoice</option><option value="email">Email</option><option value="chat">Chat</option><option value="confirmation">Confirmation</option>
                  </select>
                </label>
                <label>From
                  <input value={from} onChange={(e) => setFrom(e.target.value)} placeholder="ar@vendor.example" maxLength={120} autoComplete="off" />
                </label>
              </div>
              <label>Text
                <textarea value={text} onChange={(e) => setText(e.target.value)} maxLength={4000} placeholder={'Acme Tools — Invoice AT-5\nTotal: 120.00 USDC\nDue: 2026-12-08'} />
              </label>
              {err && <p className="err" role="alert">{err}</p>}
              <div className="acts"><button className="go" type="submit" disabled={pending}>{pending ? 'Reading…' : 'Add and re-run'}</button></div>
            </form>
            <div>
              <div className="row" style={{ marginBottom: 10 }}>
                <h3>Audit trail</h3>
                {view.topic ? <a className="sub" href={view.topic.href ?? undefined} target="_blank" rel="noreferrer">topic {view.topic.label}</a> : <span className="sub">mock topic · not on chain</span>}
              </div>
              {view.audit.length === 0 ? <p className="sub">Nothing logged yet.</p> : (
                <ol className="ledger" aria-label="HCS messages, newest first">
                  {view.audit.map((a) => (
                    <li key={`${a.seq}-${a.at}`}>
                      <span className="tid">#{a.seq}</span>
                      <span style={{ overflowWrap: 'anywhere' }}>{a.text}</span>
                      {a.link.href ? <a className="sub" href={a.link.href} target="_blank" rel="noreferrer">HashScan</a> : <span className="sub">mock</span>}
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

function Crew({ view, pending, onToggle }: { view: DeskView; pending: boolean; onToggle: (r: AgentRole, hire: boolean) => void }) {
  const localLive = view.mode === 'live' && !view.ensConfigured;
  return (
    <section className="band" style={{ background: 'var(--soft)', borderBlock: '3px solid var(--line)' }} aria-labelledby="crew-h">
      <div className="wrap">
        <div className="row" style={{ marginBottom: 16 }}>
          <h2 id="crew-h" style={{ margin: 0 }}>The crew</h2>
          <p className="sub">
            {localLive
              ? 'ENS not configured — policies are local. Fire an agent locally to test revocation.'
              : 'Each agent holds an ENS name and a policy only the manager can write. Fire one to revoke it.'}
          </p>
        </div>
        <div className="crew">
          {view.crew.map((a) => {
            const fired = a.status === 'revoked';
            return (
              <article key={a.role} className={`box ag${fired ? ' fired' : ''}`}>
                <span className="stamp" aria-hidden="true">FIRED</span>
                <Face seed={a.seed} colour={a.colour} />
                <div className="meta">
                  <div className="row">
                    <span className="tid">#{a.token}</span>
                    {a.ensLink ? <a className="sub" href={a.ensLink} target="_blank" rel="noreferrer">{a.ens}<span className="vh"> (opens ENS app)</span></a> : <span className="sub" title="Local policy registry; not on ENS">{a.ens}</span>}
                  </div>
                  <h3>{a.name}{fired && <span className="vh"> (fired)</span>}</h3>
                  <p className="sub">{a.job}</p>
                  <div className="trait"><span>Policy</span><b>{a.policy}</b></div>
                  {localLive && <p className="sub">ENS not configured — policies are local</p>}
                  {a.lastTx && <p className="sub">Last policy write: {a.lastTx.href ? <a href={a.lastTx.href} target="_blank" rel="noreferrer">{a.lastTx.label}</a> : `${a.lastTx.label} (${view.mode === 'mock' ? 'mock' : 'local'})`}</p>}
                  <button onClick={() => onToggle(a.role, fired)} disabled={pending || a.status === 'unknown'}>{fired ? 'Rehire' : 'Fire'}</button>
                </div>
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}
