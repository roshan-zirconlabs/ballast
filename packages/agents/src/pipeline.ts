import { decide, type AgentPolicy, type Challenger, type Decision, type Limits, type MarketSnapshot, type Obligation, type Planner, type Reader, type SourceDoc } from '@ballast/core';
import { AnthropicLlm, type LlmClient } from './llm.js';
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

/** reader → planner → challenger → core decide (code has the last word). */
export async function runPipeline(args: {
  agents: Agents; docs: SourceDoc[]; today: string; market: MarketSnapshot;
  policy: AgentPolicy | null; now: Date; limits?: Limits;
}): Promise<PipelineResult> {
  let obligations: Obligation[];
  try {
    obligations = await args.agents.reader.read(args.docs, args.today);
  } catch (e) {
    return { obligations: [], decisions: [], readerError: e instanceof Error ? e.message : String(e) };
  }
  const llms = args.agents.llms;
  const readerId = llms?.reader.id;
  const decisions: Decision[] = [];
  const provenance: Record<string, Provenance> = {};
  for (const o of obligations) {
    const plan = await args.agents.planner.plan(o, args.market, args.today);
    const plannerId = llms?.planner.id;
    const challenge = await args.agents.challenger.challenge(o, plan, args.market, args.docs);
    if (llms && readerId && plannerId) provenance[o.id] = { reader: readerId, planner: plannerId, challenger: llms.challenger.id };
    decisions.push(decide({ obligation: o, plan, challenge, market: args.market, policy: args.policy, now: args.now, limits: args.limits }));
  }
  return llms ? { obligations, decisions, provenance } : { obligations, decisions };
}
