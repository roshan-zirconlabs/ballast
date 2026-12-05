import type { BenchView, Mode } from '@/lib/view';

/** Server component. Shows only published eval numbers; never placeholders. */
export function Bench({ bench, mode }: { bench: BenchView; mode: Mode }) {
  return (
    <section className="band" aria-labelledby="bench-h">
      <div className="wrap">
        <h2 id="bench-h">Ballast against a simple rule</h2>
        {bench.state === 'ok' ? (
          <>
            <div className="bench">
              <div className="box score">
                <span className="sub">Correct decisions, {bench.total} test cases{bench.model ? ` · ${bench.model}` : ''}</span>
                <div className="row" style={{ justifyContent: 'start', gap: 28 }}>
                  <div><div className="big" style={{ color: 'var(--cob)' }}>{bench.ballast}</div><b>Ballast</b></div>
                  <div><div className="big" style={{ color: 'var(--mute)' }}>{bench.baseline}</div><b>Pay-on-due rule</b></div>
                  {bench.unsafe && (
                    <div><div className="big" style={{ color: 'var(--mint)' }}>{bench.unsafe.ballast}</div><b>Unsafe vs {bench.unsafe.baseline}</b></div>
                  )}
                </div>
                {bench.unsafe && (
                  <p className="sub"><b>{bench.unsafe.ballast} unsafe trades</b> vs <b>{bench.unsafe.baseline}</b> by the simple rule — every Ballast miss held money back instead of moving it wrongly.</p>
                )}
                {bench.misses.length > 0 ? (
                  <div><b>Ballast misses</b><ul className="sub" style={{ margin: '6px 0 0', paddingLeft: 18 }}>{bench.misses.map((m) => <li key={m}>{m}</li>)}</ul></div>
                ) : <p>No misses in this run.</p>}
              </div>
              <div>
                <div className="key" style={{ marginBottom: 14 }}>
                  <span><i style={{ background: 'var(--cob)' }} />Ballast</span><span><i style={{ background: 'var(--soft)' }} />Simple rule</span>
                </div>
                <div className="bars">
                  {bench.rows.map((r) => (
                    <div className="bar" key={r.label}>
                      <span>{r.label}</span>
                      <div className="trk" aria-hidden="true">
                        <div className="a" style={{ width: `${Math.max((r.ballast / r.total) * 100, 3)}%` }} />
                        <div className="r" style={{ width: `${Math.max((r.baseline / r.total) * 100, 3)}%` }} />
                      </div>
                      <b>{r.ballast} / {r.baseline}<span className="vh"> correct of {r.total}, Ballast / rule</span></b>
                    </div>
                  ))}
                </div>
              </div>
            </div>
            <p className="sub" style={{ marginTop: 20 }}>From packages/agents/eval/results.json{bench.ranAt ? `, run ${bench.ranAt.replace('T', ' ').slice(0, 19)} UTC` : ''}.</p>
          </>
        ) : (
          <div className="box empty">
            <h3>{bench.state === 'missing' ? 'Eval not run yet' : 'Eval results unreadable'}</h3>
            <p className="sub">
              {bench.state === 'missing'
                ? 'No packages/agents/eval/results.json found. The comparison appears here once the eval has been run and committed; no sample numbers are shown.'
                : bench.reason}
            </p>
            {mode === 'mock' && <p className="sub">Mock mode uses rule-based stand-ins for the agents, so they are not benchmarked here.</p>}
          </div>
        )}
      </div>
    </section>
  );
}
