import { limitsFromEnv } from '@ballast/core';
import type { Agents } from './pipeline.js';
import { AnthropicLlm } from './llm.js';
import { LlmReader } from './reader.js';
import { LlmPlanner } from './planner.js';
import { LlmChallenger } from './challenger.js';
import { FallbackLlm, GeminiLlm, XaiLlm, type IdentifiedLlm } from './providers.js';
import type { FetchLike } from './llm-shared.js';

export type Env = Record<string, string | undefined>;

export const DEFAULT_ROLE_MODELS = {
  reader: 'google:gemini-3.7-flash,google:gemini-3.5-flash,google:gemini-3.5-flash-lite,xai:grok-4.7',
  planner: 'google:gemini-3.5-flash,google:gemini-3.5-flash-lite,xai:grok-4.6',
  challenger: 'xai:grok-4.7,xai:grok-4.6,google:gemini-3.5-flash-lite',
} as const;

export const ENV_FILE_KEYS = [
  'GEMINI_API_KEY', 'GEMINI_EVAL_API_KEY', 'XAI_API_KEY', 'ANTHROPIC_API_KEY',
  'BALLAST_READER_MODEL', 'BALLAST_PLANNER_MODEL', 'BALLAST_CHALLENGER_MODEL', 'BALLAST_MODEL',
] as const;

const ROLE_ENV = {
  reader: 'BALLAST_READER_MODEL',
  planner: 'BALLAST_PLANNER_MODEL',
  challenger: 'BALLAST_CHALLENGER_MODEL',
} as const;

type RoleName = keyof typeof ROLE_ENV;
type ProviderName = 'google' | 'xai' | 'anthropic';

const KEY_FOR: Record<ProviderName, string> = {
  google: 'GEMINI_API_KEY',
  xai: 'XAI_API_KEY',
  anthropic: 'ANTHROPIC_API_KEY',
};

export interface ModelRef { provider: ProviderName; model: string; id: string }

export interface AgentBuildOpts {
  fetch?: FetchLike;
  timeoutMs?: number;
  pauseMs?: number;
  log?: (message: string) => void;
}

export function canonicalProvider(name: string): ProviderName {
  const n = name.trim().toLowerCase();
  if (n === 'google' || n === 'gemini') return 'google';
  if (n === 'xai' || n === 'grok') return 'xai';
  if (n === 'anthropic' || n === 'claude') return 'anthropic';
  throw new Error(`unknown LLM provider "${name.trim()}" (expected google, xai, or anthropic)`);
}

export function parseModelChain(spec: string): ModelRef[] {
  const out: ModelRef[] = [];
  for (const raw of spec.split(',')) {
    const entry = raw.trim();
    if (!entry) continue;
    const i = entry.indexOf(':');
    if (i <= 0 || i === entry.length - 1) throw new Error(`invalid model spec "${entry}" (expected provider:model)`);
    const provider = canonicalProvider(entry.slice(0, i));
    const model = entry.slice(i + 1).trim();
    if (!model) throw new Error(`invalid model spec "${entry}" (expected provider:model)`);
    out.push({ provider, model, id: `${provider}:${model}` });
  }
  if (!out.length) throw new Error('empty model spec (expected provider:model[,provider:model...])');
  return out;
}

function present(env: Env, name: string): string | undefined {
  const v = env[name]?.trim();
  return v || undefined;
}

function chainFor(role: RoleName, env: Env): ModelRef[] {
  const spec = env[ROLE_ENV[role]]?.trim() || DEFAULT_ROLE_MODELS[role];
  return parseModelChain(spec).filter((m) => present(env, KEY_FOR[m.provider]));
}

export function roleChainsFromEnv(env: Env): Record<RoleName, string[]> {
  return {
    reader: chainFor('reader', env).map((m) => m.id),
    planner: chainFor('planner', env).map((m) => m.id),
    challenger: chainFor('challenger', env).map((m) => m.id),
  };
}

function createLlm(m: ModelRef, apiKey: string, opts: AgentBuildOpts): IdentifiedLlm {
  const common = { apiKey, model: m.model, timeoutMs: opts.timeoutMs, pauseMs: opts.pauseMs, fetch: opts.fetch };
  if (m.provider === 'google') return new GeminiLlm(common);
  if (m.provider === 'xai') return new XaiLlm(common);
  return new AnthropicLlm({ apiKey, model: m.model });
}

function wrap(list: ModelRef[], env: Env, opts: AgentBuildOpts): IdentifiedLlm {
  const clients = list.map((m) => createLlm(m, present(env, KEY_FOR[m.provider])!, opts));
  return clients.length === 1 ? clients[0]! : new FallbackLlm(clients);
}

export function agentsFromEnv(env: Env = process.env, opts: AgentBuildOpts = {}): Agents {
  const chains = {
    reader: chainFor('reader', env),
    planner: chainFor('planner', env),
    challenger: chainFor('challenger', env),
  };
  for (const role of ['reader', 'planner', 'challenger'] as const) {
    if (chains[role].length) continue;
    const spec = env[ROLE_ENV[role]]?.trim() || DEFAULT_ROLE_MODELS[role];
    const need = [...new Set(parseModelChain(spec).map((m) => KEY_FOR[m.provider]))].join(' or ');
    throw new Error(`${role}: no LLM client (set ${need} for ${spec})`);
  }
  const plannerFirst = chains.planner[0]!;
  const challengerFirst = chains.challenger[0]!;
  if (plannerFirst.provider === challengerFirst.provider) {
    const log = opts.log ?? ((m: string) => console.warn(m));
    log(`warning: challenger first choice ${challengerFirst.id} is the same provider as planner first choice ${plannerFirst.id}`);
  }
  const llms = {
    reader: wrap(chains.reader, env, opts),
    planner: wrap(chains.planner, env, opts),
    challenger: wrap(chains.challenger, env, opts),
  };
  return {
    reader: new LlmReader(llms.reader),
    planner: new LlmPlanner(llms.planner, limitsFromEnv(env)),
    challenger: new LlmChallenger(llms.challenger),
    llms,
  };
}

export function applyEnvText(text: string, target: Env): void {
  const allowed = new Set<string>(ENV_FILE_KEYS);
  for (const line of text.split('\n')) {
    const m = line.match(/^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (!m) continue;
    const key = m[1]!;
    if (!allowed.has(key)) continue;
    const raw = m[2] ?? '';
    const isQuoted = /^["'].*["']$/.test(raw);
    const val = isQuoted ? raw.slice(1, -1) : raw.replace(/\s+#.*$/, '').trim();
    if (val && !target[key]) target[key] = val;
  }
}

export function withEvalGeminiKey<T extends Env>(env: T): T {
  const evalKey = env.GEMINI_EVAL_API_KEY?.trim();
  if (!evalKey) return env;
  return { ...env, GEMINI_API_KEY: evalKey };
}

export function ablationEnv(env: Env): Env {
  const reader = env.BALLAST_READER_MODEL?.trim() || DEFAULT_ROLE_MODELS.reader;
  return { ...env, BALLAST_READER_MODEL: reader, BALLAST_PLANNER_MODEL: reader, BALLAST_CHALLENGER_MODEL: reader };
}

export function redactSecrets(text: string, env: Env): string {
  let out = text;
  for (const k of ['GEMINI_API_KEY', 'GEMINI_EVAL_API_KEY', 'XAI_API_KEY', 'ANTHROPIC_API_KEY'] as const) {
    const v = env[k];
    if (v) out = out.split(v).join('[redacted]');
  }
  return out;
}
