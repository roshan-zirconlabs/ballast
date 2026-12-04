/**
 * Head-to-head eval: Ballast (Claude Reader → Planner → Challenger) vs the baseline rule,
 * both through core `decide` with mock market + policies. Writes eval/results.json and
 * eval/RESULTS.md. Cases are never tuned to the result; misses are reported as they are.
 *
 *   pnpm --filter @ballast/agents eval              # baseline + Ballast (multi-provider, per-role chains)
 *   pnpm --filter @ballast/agents eval --ablation   # + Ballast with every role on the reader's chain
 *   pnpm --filter @ballast/agents eval --baseline-only
 * Keys: GEMINI_EVAL_API_KEY (preferred for eval) or GEMINI_API_KEY, XAI_API_KEY, ANTHROPIC_API_KEY.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { demoMarket, demoPolicies, type MarketSnapshot } from '@ballast/core';
import { ablationEnv, agentsFromEnv, applyEnvText, roleChainsFromEnv, withEvalGeminiKey } from '../src/config.js';
import { baselineAgents } from '../src/baseline.js';
import { runPipeline, type Agents, type PipelineResult } from '../src/pipeline.js';
import { EvalCaseZ, score, type EvalCase, type Score } from './score.js';

const here = dirname(fileURLToPath(import.meta.url));

/** Shared credentials file for the project (outside every worktree). */
export const DEFAULT_ENV_FILE = '/Users/roshansingh/Documents/agentic_markets/.env.local';

/**
 * Load the LLM keys and BALLAST_*_MODEL vars (ENV_FILE_KEYS; values already in the environment win).
 * Order: $BALLAST_ENV_FILE, else DEFAULT_ENV_FILE, else ./.env. Never prints values.
 */
function loadEnv(): string | null {
  const candidates = [process.env.BALLAST_ENV_FILE, DEFAULT_ENV_FILE, resolve(process.cwd(), '.env')].filter((p): p is string => !!p);
  const p = candidates.find((c) => existsSync(c));
  if (!p) return null;
  applyEnvText(readFileSync(p, 'utf8'), process.env); // only ENV_FILE_KEYS; env values win
  return p;
}

function loadCases(): EvalCase[] {
  const dir = join(here, 'cases');
  return readdirSync(dir).filter((f) => f.endsWith('.json')).sort()
    .map((f) => EvalCaseZ.parse(JSON.parse(readFileSync(join(dir, f), 'utf8'))));
}

interface AgentRun { score: Score; result: PipelineResult; ms: number }
interface CaseResult { id: string; description: string; covers: string[]; expected: EvalCase['expected']; baseline: AgentRun; ballast: AgentRun | null; ablation?: AgentRun | null }

async function runCase(c: EvalCase, agents: Agents): Promise<AgentRun> {
  const now = new Date(`${c.today}T12:00:00Z`);
  const market: MarketSnapshot = { ...demoMarket(now), ...(c.market ?? {}) };
  const policy = demoPolicies.find((p) => p.role === 'planner') ?? null;
  const t0 = Date.now();
  const result = await runPipeline({ agents, docs: c.docs, today: c.today, market, policy, now });
  return { score: score(c, result), result, ms: Date.now() - t0 };
}

async function pool<T, R>(items: T[], n: number, f: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await f(items[k]!); }
  }));
  return out;
}

const fmtV = (s: Score) => `${s.verdict}${s.amountUsd !== null ? ` ${s.amountUsd}` : ''}`;
const mark = (s: Score) => (s.correct ? '✅' : s.miss === 'unsafe' ? '❌ unsafe' : s.miss === 'cautious' ? '⚠️ cautious' : '⚠️ wrong hold');

function totals(runs: AgentRun[]) {
  return {
    correct: runs.filter((r) => r.score.correct).length, total: runs.length,
    unsafe: runs.filter((r) => r.score.miss === 'unsafe').length,
    cautious: runs.filter((r) => r.score.miss === 'cautious').length,
    wrongHold: runs.filter((r) => r.score.miss === 'wrong_hold').length,
  };
}

function markdown(results: CaseResult[], meta: Record<string, unknown>): string {
  const ran = results.every((r) => r.ballast);
  const b = totals(results.map((r) => r.baseline));
  const a = ran ? totals(results.map((r) => r.ballast!)) : null;
  const L: string[] = [];
  L.push('# Ballast vs baseline — eval results', '');
  L.push(`Generated ${meta.generatedAt} · model \`${meta.model}\` · ${results.length} cases · today/market from core fixtures (vol overrides per case).`, '');
  L.push('Baseline rule: *every invoice with an amount and a due date ≤ 14 days → convert; else wait* (regex reader, no LLM). Both go through the same core `decide` (limits, policy, calculator), so the comparison isolates the agent layer.', '');
  L.push('Miss kinds: **unsafe** = money moves when it should not, twice, or for the wrong amount · **cautious** = a payable bill was held · **wrong hold** = held, but with a different non-convert verdict than expected.', '');
  if (!ran) L.push(`> **Ballast live eval has NOT run**: ${meta.ballastSkippedReason}. Only the baseline column is real. No Ballast numbers are claimed.`, '');
  L.push('## Totals', '', '| Agent | Correct | Unsafe misses | Cautious misses | Wrong holds |', '|---|---|---|---|---|');
  L.push(`| Baseline | ${b.correct}/${b.total} | ${b.unsafe} | ${b.cautious} | ${b.wrongHold} |`);
  L.push(a ? `| Ballast | ${a.correct}/${a.total} | ${a.unsafe} | ${a.cautious} | ${a.wrongHold} |` : '| Ballast | not run | – | – | – |');
  L.push('', '## Per case', '', '| Case | Covers | Expected | Baseline | Ballast |', '|---|---|---|---|---|');
  for (const r of results) {
    const exp = `${r.expected.verdict}${r.expected.amountUsd !== undefined ? ` ${r.expected.amountUsd}` : ''}`;
    L.push(`| ${r.id} | ${r.covers.join(', ')} | ${exp} | ${fmtV(r.baseline.score)} ${mark(r.baseline.score)} | ${r.ballast ? `${fmtV(r.ballast.score)} ${mark(r.ballast.score)}` : 'not run'} |`);
  }
  L.push('', '## Every miss, stated plainly', '');
  for (const [name, key] of [['Ballast', 'ballast'], ['Baseline', 'baseline']] as const) {
    L.push(`### ${name}`, '');
    if (key === 'ballast' && !ran) { L.push('Not run.', ''); continue; }
    const misses = results.filter((r) => !r[key]!.score.correct);
    if (!misses.length) L.push('No misses.');
    for (const r of misses) {
      const run = r[key]!;
      L.push(`- **${r.id}** (${run.score.miss}): ${run.score.missReason}. Expected ${r.expected.verdict} — ${r.expected.why}.`);
      if (key === 'ballast') for (const d of run.result.decisions) {
        L.push(`  - \`${d.obligationId}\` ${d.finalVerdict} (plan ${d.plan.verdict}; flags: ${(run.result.obligations.find((o) => o.id === d.obligationId)?.flags ?? []).join(', ') || 'none'}; veto: ${d.challenge.veto}) — ${d.plan.reasons.join(' / ')}`);
      }
    }
    L.push('');
  }
  return L.join('\n') + '\n';
}

async function main() {
  const envPath = loadEnv();
  const baselineOnly = process.argv.includes('--baseline-only');
  const ablation = process.argv.includes('--ablation');
  const cases = loadCases();
  const env = withEvalGeminiKey({ ...process.env });
  let ballast: Agents | null = null;
  let ablated: Agents | null = null;
  let ballastSkippedReason: string | null = baselineOnly ? 'run with --baseline-only' : null;
  if (!ballastSkippedReason) {
    try {
      ballast = agentsFromEnv(env);
      if (ablation) ablated = agentsFromEnv(ablationEnv(env), { log: () => {} });
    } catch (e) {
      ballastSkippedReason = `${e instanceof Error ? e.message : String(e)} (env or ${envPath ?? 'any .env'})`;
    }
  }
  const chains = ballast ? roleChainsFromEnv(env) : null;
  console.log(`${cases.length} cases · baseline${ballast ? ' + Ballast' : ''}${ablated ? ' + ablation' : ''}`);
  if (chains) for (const [role, c] of Object.entries(chains)) console.log(`  ${role.padEnd(10)} ${c.join(' → ')}`);

  // one case at a time: free-tier quotas; providers also pause after 429/503
  const results: CaseResult[] = await pool(cases, 1, async (c) => {
    const baseline = await runCase(c, baselineAgents());
    const b = ballast ? await runCase(c, ballast) : null;
    const a = ablated ? await runCase(c, ablated) : null;
    console.log(`${c.id.padEnd(30)} expected ${c.expected.verdict.padEnd(7)} baseline ${fmtV(baseline.score).padEnd(14)} ballast ${b ? fmtV(b.score) : 'not run'}${a ? `  ablation ${fmtV(a.score)}` : ''}`);
    return { id: c.id, description: c.description, covers: c.covers, expected: c.expected, baseline, ballast: b, ablation: a };
  });

  const meta = { generatedAt: new Date().toISOString(), model: chains ? JSON.stringify(chains) : 'n/a (Ballast not run)', ballastSkippedReason, cases: cases.length };
  const json = {
    meta: { ...meta, chains, ablationChain: ablated ? roleChainsFromEnv(ablationEnv(env)).reader : null },
    totals: {
      baseline: totals(results.map((r) => r.baseline)),
      ballast: ballast ? totals(results.map((r) => r.ballast!)) : null,
      ablation: ablated ? totals(results.map((r) => r.ablation!)) : null,
    },
    cases: results.map((r) => ({
      id: r.id, covers: r.covers, expected: r.expected,
      baseline: summarize(r.baseline), ballast: r.ballast ? summarize(r.ballast) : null,
      ablation: r.ablation ? summarize(r.ablation) : null,
    })),
  };
  writeFileSync(resolve(here, 'results.json'), JSON.stringify(json, (_k, v) => (typeof v === 'bigint' ? v.toString() : v), 2) + '\n');
  writeFileSync(resolve(here, 'RESULTS.md'), markdown(results, meta));
  console.log(`baseline ${json.totals.baseline.correct}/${cases.length}`
    + (json.totals.ballast ? ` · ballast ${json.totals.ballast.correct}/${cases.length}` : ' · ballast not run')
    + (json.totals.ablation ? ` · ablation ${json.totals.ablation.correct}/${cases.length}` : ''));
}

function summarize(r: AgentRun) {
  return {
    score: r.score, ms: r.ms, readerError: r.result.readerError ?? null, provenance: r.result.provenance ?? null,
    obligations: r.result.obligations,
    decisions: r.result.decisions.map((d) => ({
      obligationId: d.obligationId, finalVerdict: d.finalVerdict, plan: d.plan, challenge: d.challenge,
      violations: d.calc?.violations ?? [], amountUsd: d.calc?.amountUsd ?? null, hash: d.hash,
    })),
  };
}

main().catch((e) => { console.error(e); process.exit(1); });
