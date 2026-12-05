import 'server-only';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { BenchRow, BenchView } from './view';

/**
 * Reads packages/agents/eval/results.json (written by the agents session). Never invents
 * numbers: missing file → "missing"; unknown shape → "invalid".
 *
 * Accepted shapes (tolerant until the agents session fixes one):
 *  A) { model?, ranAt?, cases: [{ id, category|label?, expected, ballast|ballastVerdict, baseline|baselineVerdict }] }
 *  B) { model?, ranAt?, ballast: {correct,total}, baseline: {correct,total}, categories?: [{label,total,ballast,baseline}] }
 */
const FILE = resolve(process.cwd(), '../../packages/agents/eval/results.json');

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown) => (typeof v === 'string' ? v : null);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** Verdict from `"ask"`, `{ verdict }` or the eval runner's `{ score: { verdict } }`. */
function verdictOf(v: unknown): string | null {
  if (typeof v === 'string') return v;
  if (!isObj(v)) return null;
  return str(v.verdict) ?? (isObj(v.score) ? str(v.score.verdict) : null);
}

/** The eval runner's own `score.correct` (verdict and amount), when present. */
function correctOf(v: unknown): boolean | null {
  return isObj(v) && isObj(v.score) && typeof v.score.correct === 'boolean' ? v.score.correct : null;
}

/** "reader gemini-3.7-flash · planner … · challenger grok-4.7": first model of each chain. */
function chainsLabel(v: unknown): string | null {
  if (!isObj(v)) return null;
  const parts = Object.entries(v).flatMap(([role, chain]) =>
    Array.isArray(chain) && typeof chain[0] === 'string' ? [`${role} ${chain[0].replace(/^[a-z]+:/, '')}`] : []);
  return parts.length ? parts.join(' · ') : null;
}

export async function readBench(): Promise<BenchView> {
  let raw: string;
  try {
    raw = await readFile(FILE, 'utf8');
  } catch {
    return { state: 'missing' };
  }
  let j: unknown;
  try {
    j = JSON.parse(raw);
  } catch {
    return { state: 'invalid', reason: 'results.json is not valid JSON.' };
  }
  if (!isObj(j)) return { state: 'invalid', reason: 'results.json is not an object.' };
  const meta = isObj(j.meta) ? j.meta : {};
  const model = str(j.model) ?? chainsLabel(meta.chains) ?? str(meta.model);
  const ranAt = str(j.ranAt) ?? str(j.ran_at) ?? str(j.timestamp) ?? str(meta.generatedAt);

  const totals = isObj(j.totals) ? j.totals : null;
  const tBallast = totals && isObj(totals.ballast) ? num(totals.ballast.unsafe) : null;
  const tBaseline = totals && isObj(totals.baseline) ? num(totals.baseline.unsafe) : null;
  const unsafe = tBallast !== null && tBaseline !== null ? { ballast: tBallast, baseline: tBaseline } : undefined;

  if (Array.isArray(j.cases)) {
    const rows = new Map<string, BenchRow>();
    const misses: string[] = [];
    let ballast = 0, baseline = 0, total = 0;
    for (const c of j.cases) {
      if (!isObj(c)) continue;
      const expected = str(c.expected) ?? (isObj(c.expected) ? str(c.expected.verdict) : null);
      const b = verdictOf(c.ballast) ?? str(c.ballastVerdict);
      const r = verdictOf(c.baseline) ?? str(c.baselineVerdict);
      if (!expected || !b || !r) continue;
      const covers = Array.isArray(c.covers) ? str(c.covers[0]) : null;
      const label = str(c.category) ?? str(c.label) ?? (covers ? covers.charAt(0).toUpperCase() + covers.slice(1) : 'Other');
      const row = rows.get(label) ?? { label, total: 0, ballast: 0, baseline: 0 };
      row.total++; total++;
      // The eval's own score also checks the amount, so prefer it over a bare verdict match.
      const bOk = correctOf(c.ballast) ?? b === expected;
      const rOk = correctOf(c.baseline) ?? r === expected;
      if (bOk) { row.ballast++; ballast++; } else misses.push(`${str(c.id) ?? label}: expected ${expected}, Ballast said ${b}`);
      if (rOk) { row.baseline++; baseline++; }
      rows.set(label, row);
    }
    if (!total) return { state: 'invalid', reason: 'results.json has no readable cases.' };
    return { state: 'ok', total, ballast, baseline, rows: [...rows.values()], misses, model, ranAt, ...(unsafe ? { unsafe } : {}) };
  }

  if (isObj(j.ballast) && isObj(j.baseline)) {
    const total = num(j.ballast.total), ballast = num(j.ballast.correct), baseline = num(j.baseline.correct);
    if (total === null || ballast === null || baseline === null) return { state: 'invalid', reason: 'Summary counts are missing.' };
    const rows: BenchRow[] = Array.isArray(j.categories)
      ? j.categories.filter(isObj).flatMap((c) => {
        const label = str(c.label), t = num(c.total), a = num(c.ballast), r = num(c.baseline);
        return label && t !== null && a !== null && r !== null ? [{ label, total: t, ballast: a, baseline: r }] : [];
      })
      : [];
    const misses = Array.isArray(j.misses) ? j.misses.filter((m): m is string => typeof m === 'string') : [];
    return { state: 'ok', total, ballast, baseline, rows, misses, model, ranAt };
  }
  return { state: 'invalid', reason: 'Unrecognised results.json shape.' };
}
