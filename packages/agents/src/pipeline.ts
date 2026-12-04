import { decide, type AgentPolicy, type Challenger, type Decision, type Limits, type MarketSnapshot, type Obligation, type Planner, type Reader, type SourceDoc } from '@ballast/core';
import { AnthropicLlm, type LlmClient } from './llm.js';
import { LlmReader } from './reader.js';
import { LlmPlanner } from './planner.js';
import { LlmChallenger } from './challenger.js';

export interface Agents { reader: Reader; planner: Planner; challenger: Challenger }

export function ballastAgents(llm: LlmClient = new AnthropicLlm()): Agents {
  return { reader: new LlmReader(llm), planner: new LlmPlanner(llm), challenger: new LlmChallenger(llm) };
}

export interface PipelineResult {
  obligations: Obligation[];
  decisions: Decision[];
  /** Set when the Reader failed: nothing is paid; a human must look. */
  readerError?: string;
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
  const decisions: Decision[] = [];
  for (const o of obligations) {
    const plan = await args.agents.planner.plan(o, args.market, args.today);
    const challenge = await args.agents.challenger.challenge(o, plan, args.market, args.docs);
    decisions.push(decide({ obligation: o, plan, challenge, market: args.market, policy: args.policy, now: args.now, limits: args.limits }));
  }
  return { obligations, decisions };
}
