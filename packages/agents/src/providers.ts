import type { LlmClient, LlmRequest } from './llm.js';
import { answerStore, extractJsonText, isFallbackError, noteModel, postJson, ProviderError, type FetchLike } from './llm-shared.js';

export { resetProviderGates } from './llm-shared.js';

export interface IdentifiedLlm extends LlmClient {
  readonly provider: string;
  readonly model: string;
  readonly id: string;
}

export interface HttpLlmOpts {
  apiKey: string;
  model: string;
  timeoutMs?: number;
  pauseMs?: number;
  fetch?: FetchLike;
}

const GEMINI_STRIP = new Set([
  '$schema', '$id', '$comment',
  'minLength', 'maxLength', 'min_length', 'max_length',
  'minProperties', 'maxProperties', 'min_properties', 'max_properties',
  'uniqueItems', 'unique_items',
  'contains', 'minContains', 'maxContains', 'min_contains', 'max_contains',
  'exclusiveMinimum', 'exclusiveMaximum', 'exclusive_minimum', 'exclusive_maximum',
  'pattern', 'multipleOf', 'multiple_of',
  'const', 'oneOf', 'allOf', 'not', 'if', 'then', 'else',
  'dependentRequired', 'dependentSchemas', 'dependent_required', 'dependent_schemas',
  'examples', 'default', 'example',
  'unevaluatedProperties', 'unevaluatedItems', 'propertyNames',
  'unevaluated_properties', 'unevaluated_items', 'property_names',
]);

export function toGeminiSchema(schema: Record<string, unknown>): Record<string, unknown> {
  const walk = (n: unknown): unknown => {
    if (Array.isArray(n)) return n.map(walk);
    if (!n || typeof n !== 'object') return n;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(n as Record<string, unknown>)) {
      if (GEMINI_STRIP.has(k)) continue;
      out[k] = k === 'properties'
        ? Object.fromEntries(Object.entries(v as object).map(([pk, pv]) => [pk, walk(pv)]))
        : walk(v);
    }
    return out;
  };
  return walk(schema) as Record<string, unknown>;
}

function textFromGemini(body: unknown): string {
  const cand = (body as { candidates?: Array<Record<string, unknown>> })?.candidates?.[0];
  if (!cand) {
    const reason = (body as { promptFeedback?: { blockReason?: string } })?.promptFeedback?.blockReason;
    throw new Error(reason ? `blocked: ${reason}` : 'empty response');
  }
  const finish = cand.finishReason as string | undefined;
  if (finish === 'MAX_TOKENS') throw new Error('output truncated at max_tokens');
  if (finish && finish !== 'STOP' && finish !== 'FINISH_REASON_UNSPECIFIED') {
    throw new Error(`finish ${finish}${cand.finishMessage ? `: ${cand.finishMessage}` : ''}`);
  }
  const parts = Array.isArray((cand.content as { parts?: unknown[] } | undefined)?.parts)
    ? (cand.content as { parts: Array<{ text?: string; thought?: boolean }> }).parts
    : [];
  const text = parts.filter((p) => p && typeof p.text === 'string' && !p.thought).map((p) => p.text ?? '').join('');
  if (!text.trim()) throw new Error('empty response');
  return extractJsonText(text);
}

function textFromXai(body: unknown): string {
  const choice = (body as { choices?: Array<Record<string, unknown>> })?.choices?.[0];
  if (!choice) throw new Error('empty response');
  if (choice.finish_reason === 'length') throw new Error('output truncated at max_tokens');
  const content = (choice.message as { content?: unknown } | undefined)?.content;
  let text = '';
  if (typeof content === 'string') text = content;
  else if (Array.isArray(content)) text = content.map((p) => (typeof p === 'string' ? p : (p as { text?: string })?.text ?? '')).join('');
  if (!text.trim()) throw new Error('empty response');
  return extractJsonText(text);
}

const fetchDefault: FetchLike = (input, init) => globalThis.fetch(input, init);

export class GeminiLlm implements IdentifiedLlm {
  readonly provider = 'google';
  readonly model: string;
  readonly id: string;
  private apiKey: string;
  private timeoutMs: number;
  private pauseMs: number;
  private fetchImpl: FetchLike;

  constructor(opts: HttpLlmOpts) {
    this.apiKey = opts.apiKey;
    this.model = opts.model;
    this.id = `google:${opts.model}`;
    this.timeoutMs = opts.timeoutMs ?? 60_000;
    this.pauseMs = opts.pauseMs ?? 4_000;
    this.fetchImpl = opts.fetch ?? fetchDefault;
  }

  async complete(req: LlmRequest): Promise<string> {
    const body = await postJson({
      provider: this.provider,
      model: this.model,
      secret: this.apiKey,
      url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.model)}:generateContent`,
      headers: { 'x-goog-api-key': this.apiKey },
      timeoutMs: this.timeoutMs,
      pauseMs: this.pauseMs,
      fetchImpl: this.fetchImpl,
      body: {
        systemInstruction: { parts: [{ text: req.system }] },
        contents: [{ role: 'user', parts: [{ text: req.user }] }],
        generationConfig: {
          responseMimeType: 'application/json',
          responseJsonSchema: toGeminiSchema(req.schema),
          maxOutputTokens: req.maxTokens ?? 16_000,
        },
      },
    });
    const text = textFromGemini(body);
    noteModel(this.id);
    return text;
  }
}

export class XaiLlm implements IdentifiedLlm {
  readonly provider = 'xai';
  readonly model: string;
  readonly id: string;
  private apiKey: string;
  private timeoutMs: number;
  private pauseMs: number;
  private fetchImpl: FetchLike;

  constructor(opts: HttpLlmOpts) {
    this.apiKey = opts.apiKey;
    this.model = opts.model;
    this.id = `xai:${opts.model}`;
    this.timeoutMs = opts.timeoutMs ?? 60_000;
    this.pauseMs = opts.pauseMs ?? 4_000;
    this.fetchImpl = opts.fetch ?? fetchDefault;
  }

  async complete(req: LlmRequest): Promise<string> {
    const body = await postJson({
      provider: this.provider,
      model: this.model,
      secret: this.apiKey,
      url: 'https://api.x.ai/v1/chat/completions',
      headers: { authorization: `Bearer ${this.apiKey}` },
      timeoutMs: this.timeoutMs,
      pauseMs: this.pauseMs,
      fetchImpl: this.fetchImpl,
      body: {
        model: this.model,
        messages: [
          { role: 'system', content: req.system },
          { role: 'user', content: req.user },
        ],
        response_format: { type: 'json_schema', json_schema: { name: req.role, schema: req.schema, strict: true } },
        max_tokens: req.maxTokens ?? 16_000,
      },
    });
    const text = textFromXai(body);
    noteModel(this.id);
    return text;
  }
}

const QUOTA_COOLDOWN_MS = 120_000;
const RATE_COOLDOWN_MS = 20_000;

export class FallbackLlm implements IdentifiedLlm {
  answeredBy?: string;
  private cooldownUntil = new Map<string, number>();
  constructor(readonly clients: IdentifiedLlm[]) {
    if (clients.length === 0) throw new Error('FallbackLlm needs at least one client');
  }
  private get current(): IdentifiedLlm {
    const active = answerStore.getStore()?.model;
    return this.clients.find((c) => c.id === active)
      ?? this.clients.find((c) => c.id === this.answeredBy)
      ?? this.clients[0]!;
  }
  /** identity of the client that answered last (first in the chain before any call) */
  get provider() { return this.current.provider; }
  get model() { return this.current.model; }
  get id() { return this.current.id; }
  async complete(req: LlmRequest): Promise<string> {
    const now = Date.now();
    // Try non-cooled-down clients first, keeping cooled-down ones as last-resort fallback.
    const ready = this.clients.filter((c) => (this.cooldownUntil.get(c.id) ?? 0) <= now);
    const cooled = this.clients.filter((c) => (this.cooldownUntil.get(c.id) ?? 0) > now);
    const ordered = [...ready, ...cooled];

    let last: unknown;
    for (let i = 0; i < ordered.length; i++) {
      const c = ordered[i]!;
      try {
        const text = await c.complete(req);
        this.answeredBy = c.id;
        noteModel(c.id);
        return text;
      } catch (e) {
        last = e;
        if (e instanceof ProviderError) {
          if (e.status === 401 || e.status === 402 || e.status === 403) {
            this.cooldownUntil.set(c.id, Date.now() + QUOTA_COOLDOWN_MS);
          } else if (e.status === 429 || e.status === 503) {
            this.cooldownUntil.set(c.id, Date.now() + RATE_COOLDOWN_MS);
          }
        }
        if (!isFallbackError(e) || i === ordered.length - 1) throw e;
      }
    }
    throw last instanceof Error ? last : new Error('all providers failed');
  }
}
