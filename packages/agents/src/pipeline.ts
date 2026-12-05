import { decide, type AgentPolicy, type Challenger, type Decision, type Limits, type MarketSnapshot, type Obligation, type Planner, type Reader, type SourceDoc } from '@ballast/core';
import { AnthropicLlm, type LlmClient } from './llm.js';
import { answerStore, type AnswerBox } from './llm-shared.js';
import { LlmReader } from './reader.js';
import { LlmPlanner } from './planner.js';
import { LlmChallenger } from './challenger.js';

/** Identity of the model behind a role; for a fallback chain, the one that answered last. */
export interface ModelIdentity { readonly id: string }

export interface Agents {
  reader: Reader; planner: Planner; challenger: Challenger;
  /** set by `agentsFromEnv`; lets the pipeline record which provider:model made each output */
  llms?: { reader: ModelIdentity; planner: ModelIdentity; challenger: ModelIdentity };
}

export interface Provenance { reader: string; planner: string; challenger: string }

export function ballastAgents(llm: LlmClient = new AnthropicLlm()): Agents {
  return { reader: new LlmReader(llm), planner: new LlmPlanner(llm), challenger: new LlmChallenger(llm) };
}

export interface PipelineResult {
  obligations: Obligation[];
  decisions: Decision[];
  /** Set when the Reader failed: nothing is paid; a human must look. */
  readerError?: string;
  /** obligationId → provider:model per role (only when agents expose `llms`) */
  provenance?: Record<string, Provenance>;
}

async function withAnswer<T>(fallback: string | undefined, fn: () => Promise<T>): Promise<{ value: T; model: string | undefined }> {
  const box: AnswerBox = {};
  const value = await answerStore.run(box, fn);
  return { value, model: box.model ?? fallback };
}

/** reader → planner → challenger → core decide (code has the last word). */
export async function runPipeline(args: {
  agents: Agents; docs: SourceDoc[]; today: string; market: MarketSnapshot;
  policy: AgentPolicy | null; now: Date; limits?: Limits;
}): Promise<PipelineResult> {
  const llms = args.agents.llms;
  let obligations: Obligation[];
  let readerId: string | undefined;
  try {
    const res = await withAnswer(llms?.reader.id, () => args.agents.reader.read(args.docs, args.today));
    obligations = res.value;
    readerId = res.model ?? llms?.reader.id;
  } catch (e) {
    return { obligations: [], decisions: [], readerError: e instanceof Error ? e.message : String(e) };
  }
  const decisions: Decision[] = [];
  const provenance: Record<string, Provenance> = {};
  for (const o of obligations) {
    const planRes = await withAnswer(llms?.planner.id, () => args.agents.planner.plan(o, args.market, args.today));
    const plan = planRes.value;
    const plannerId = planRes.model ?? llms?.planner.id;
    const chalRes = await withAnswer(llms?.challenger.id, () => args.agents.challenger.challenge(o, plan, args.market, args.docs));
    const challenge = chalRes.value;
    const wasSkipped = plan.verdict !== 'convert' && challenge.objections[0]?.startsWith('not challenged:');
    const challengerId = wasSkipped ? 'skipped' : (chalRes.model ?? llms?.challenger.id ?? 'unknown');
    if (llms && readerId && plannerId) provenance[o.id] = { reader: readerId, planner: plannerId, challenger: challengerId };
    decisions.push(decide({ obligation: o, plan, challenge, market: args.market, policy: args.policy, now: args.now, limits: args.limits }));
  }
  return llms ? { obligations, decisions, provenance } : { obligations, decisions };
}
