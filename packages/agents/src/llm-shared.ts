import { AsyncLocalStorage } from 'node:async_hooks';

export interface AnswerBox { model?: string }

export const answerStore = new AsyncLocalStorage<AnswerBox>();

export function noteModel(model: string) {
  const box = answerStore.getStore();
  if (box) box.model = model;
}

export class ProviderError extends Error {
  readonly provider: string;
  readonly model: string;
  readonly status?: number;
  constructor(provider: string, model: string, status: number | undefined, detail: string) {
    super(status !== undefined ? `${provider} ${model} HTTP ${status}: ${detail}` : `${provider} ${model}: ${detail}`);
    this.name = 'ProviderError';
    this.provider = provider;
    this.model = model;
    this.status = status;
  }
}

export function isFallbackError(e: unknown): boolean {
  if (e instanceof ProviderError) {
    if (e.status === 429 || (typeof e.status === 'number' && e.status >= 500)) return true;
    // account problems at that provider (bad key, out of credit, forbidden): try the next provider.
    // 400/404/422 stay fatal — they mean our request is wrong and would fail everywhere.
    if (e.status === 401 || e.status === 402 || e.status === 403) return true;
    if (e.status === undefined && /timeout|network error/i.test(e.message)) return true;
    return false;
  }
  if (e instanceof TypeError) return true;
  if (e instanceof Error) {
    if (e.name === 'AbortError' || e.name === 'TimeoutError') return true;
    const status = (e as { status?: unknown }).status;
    if (typeof status === 'number' && (status === 429 || status === 401 || status === 402 || status === 403 || status >= 500)) {
      return true;
    }
    if (/^(?:output truncated at max_tokens|blocked:|finish |empty response$|no JSON object in response$)/.test(e.message)) {
      return true;
    }
  }
  return false;
}

export function redact(text: string, secret: string): string {
  if (!secret) return text;
  return text.split(secret).join('[redacted]');
}

export function extractJsonText(text: string): string {
  const t = text.trim();
  const candidates: string[] = [t];
  const fenced = t.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fenced?.[1]) candidates.push(fenced[1].trim());
  const start = t.indexOf('{');
  const end = t.lastIndexOf('}');
  if (start >= 0 && end > start) candidates.push(t.slice(start, end + 1));
  for (const c of candidates) {
    try { JSON.parse(c); return c; } catch { /* next */ }
  }
  throw new Error('no JSON object in response');
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

class ProviderGate {
  private tail: Promise<void> = Promise.resolve();
  private notBefore = 0;
  run<T>(fn: () => Promise<T>): Promise<T> {
    const prev = this.tail;
    let release!: () => void;
    this.tail = new Promise<void>((res) => { release = res; });
    return prev.then(async () => {
      const wait = this.notBefore - Date.now();
      if (wait > 0) await sleep(wait);
      try { return await fn(); }
      finally { release(); }
    });
  }
  penalize(ms: number) {
    if (ms > 0) this.notBefore = Math.max(this.notBefore, Date.now() + ms);
  }
}

const gates = new Map<string, ProviderGate>();

export function providerGate(provider: string): ProviderGate {
  let g = gates.get(provider);
  if (!g) { g = new ProviderGate(); gates.set(provider, g); }
  return g;
}

export function resetProviderGates() { gates.clear(); }

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export async function postJson(opts: {
  provider: string;
  model: string;
  secret: string;
  url: string;
  headers: Record<string, string>;
  body: unknown;
  timeoutMs: number;
  pauseMs: number;
  fetchImpl: FetchLike;
}): Promise<unknown> {
  const gate = providerGate(opts.provider);
  return gate.run(async () => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs);
    try {
      let res: Response;
      try {
        res = await opts.fetchImpl(opts.url, {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...opts.headers },
          body: JSON.stringify(opts.body),
          signal: ctrl.signal,
        });
      } catch (e) {
        if (ctrl.signal.aborted || (e instanceof Error && (e.name === 'AbortError' || e.name === 'TimeoutError'))) {
          throw new ProviderError(opts.provider, opts.model, undefined, `timeout after ${opts.timeoutMs}ms`);
        }
        const msg = e instanceof Error ? e.message : String(e);
        throw new ProviderError(opts.provider, opts.model, undefined, `network error: ${redact(msg, opts.secret)}`);
      }
      const raw = await res.text();
      const safe = redact(raw, opts.secret).slice(0, 500);
      if (res.status === 429 || res.status === 503) gate.penalize(opts.pauseMs);
      if (!res.ok) throw new ProviderError(opts.provider, opts.model, res.status, safe || res.statusText);
      try { return raw ? JSON.parse(raw) : {}; }
      catch { throw new ProviderError(opts.provider, opts.model, res.status, 'response was not JSON'); }
    } finally {
      clearTimeout(timer);
    }
  });
}
