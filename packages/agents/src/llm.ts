/**
 * Thin, mockable LLM seam. Agents never touch the Anthropic SDK directly: they call
 * `structured()`, which asks for JSON matching a schema, validates it with zod, retries
 * once with the validation error, and otherwise throws `AgentOutputError` so the caller
 * can fail safe.
 */
import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import type { AgentRole } from '@ballast/core';
import { noteModel } from './llm-shared.js';

export interface LlmRequest {
  role: AgentRole;
  system: string;
  user: string;
  /** JSON schema the response must follow (structured outputs). */
  schema: Record<string, unknown>;
  maxTokens?: number;
}

export interface LlmClient {
  /** Returns the model's raw text (expected to be JSON). Throws on API failure or refusal. */
  complete(req: LlmRequest): Promise<string>;
}

export class AgentOutputError extends Error {
  constructor(public readonly role: AgentRole, message: string, public readonly attempts: string[]) {
    super(`${role}: ${message}`);
    this.name = 'AgentOutputError';
  }
}

export const DEFAULT_MODEL = 'claude-sonnet-5-5';
export function modelFromEnv(env: Record<string, string | undefined> = process.env): string {
  return env.BALLAST_MODEL?.trim() || DEFAULT_MODEL;
}

/** Models that accept the server-side refusal fallback (`fallbacks: "default"`). */
const FALLBACK_MODELS = new Set(['claude-sonnet-5-5', 'claude-opus-5-5', 'claude-opus-5', 'claude-fable-5-1', 'claude-fable-5-2']);

/** Minimal surface of the SDK we use — lets tests pass a fake client without network. */
export interface AnthropicLike {
  beta: { messages: { create(params: any): Promise<any> } };
}

export class AnthropicLlm implements LlmClient {
  readonly provider = 'anthropic';
  readonly model: string;
  private client: AnthropicLike;
  constructor(opts: { client?: AnthropicLike; model?: string; apiKey?: string } = {}) {
    this.model = opts.model ?? modelFromEnv();
    this.client = opts.client ?? (new Anthropic(opts.apiKey ? { apiKey: opts.apiKey } : {}) as unknown as AnthropicLike);
  }
  get id() { return `anthropic:${this.model}`; }

  async complete(req: LlmRequest): Promise<string> {
    const useFallbacks = FALLBACK_MODELS.has(this.model);
    const res = await this.client.beta.messages.create({
      model: this.model,
      max_tokens: req.maxTokens ?? 16000,
      system: req.system,
      messages: [{ role: 'user', content: req.user }],
      output_config: { format: { type: 'json_schema', schema: req.schema } },
      ...(useFallbacks ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' } : {}),
    });
    if (res.stop_reason === 'refusal') throw new Error(`model refused (${res.stop_details?.category ?? 'unknown'})`);
    if (res.stop_reason === 'max_tokens') throw new Error('output truncated at max_tokens');
    const text = (res.content as Array<{ type: string; text?: string }>)
      .filter((b) => b.type === 'text')
      .map((b) => b.text ?? '')
      .join('');
    if (!text.trim()) throw new Error('empty response');
    noteModel(this.id);
    return text;
  }
}

/**
 * JSON schema for structured outputs from a zod schema: every object closed
 * (additionalProperties:false) and value constraints stripped (zod still enforces them).
 */
export function toStrictJsonSchema(schema: z.ZodType): Record<string, unknown> {
  const raw = z.toJSONSchema(schema, { target: 'draft-7', io: 'output' }) as Record<string, unknown>;
  const STRIP = new Set(['$schema', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum',
    'minLength', 'maxLength', 'pattern', 'minItems', 'maxItems', 'format']);
  const walk = (n: unknown): unknown => {
    if (Array.isArray(n)) return n.map(walk);
    if (!n || typeof n !== 'object') return n;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(n)) if (!STRIP.has(k)) out[k] = k === 'properties'
      ? Object.fromEntries(Object.entries(v as object).map(([pk, pv]) => [pk, walk(pv)]))
      : walk(v);
    if (out.type === 'object') {
      out.additionalProperties = false;
      out.required = Object.keys((out.properties as object) ?? {});
    }
    return out;
  };
  return walk(raw) as Record<string, unknown>;
}

function extractJson(text: string): unknown {
  const t = text.trim();
  const candidates: string[] = [t];
  const fenced = t.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fenced?.[1]) candidates.push(fenced[1].trim());
  const start = t.indexOf('{'); const end = t.lastIndexOf('}');
  if (start >= 0 && end > start) candidates.push(t.slice(start, end + 1));
  for (const c of candidates) {
    try { return JSON.parse(c); } catch { /* next */ }
  }
  throw new Error('no JSON object in response');
}

/** Ask for structured output, validate, retry once with the error, then throw AgentOutputError. */
export async function structured<S extends z.ZodType>(
  llm: LlmClient,
  args: { role: AgentRole; system: string; user: string; schema: S; maxTokens?: number },
): Promise<z.infer<S>> {
  const jsonSchema = toStrictJsonSchema(args.schema);
  const attempts: string[] = [];
  let user = args.user;
  for (let attempt = 0; attempt < 2; attempt++) {
    let problem: string;
    try {
      const text = await llm.complete({ role: args.role, system: args.system, user, schema: jsonSchema, maxTokens: args.maxTokens });
      const parsed = args.schema.safeParse(extractJson(text));
      if (parsed.success) return parsed.data;
      problem = `schema validation failed: ${parsed.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`;
    } catch (e) {
      problem = e instanceof Error ? e.message : String(e);
    }
    attempts.push(problem);
    user = `${args.user}\n\nYour previous answer was rejected (${problem}). Reply again with only JSON that matches the schema.`;
  }
  throw new AgentOutputError(args.role, `invalid output after retry: ${attempts.join(' | ')}`, attempts);
}
