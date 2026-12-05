import { describe, expect, it, vi } from 'vitest';
import { auditConfirmation, DEMO_TODAY, demoDocs, demoMarket, demoPolicies, type Obligation, type Plan } from '@ballast/core';
import { AgentOutputError, AnthropicLlm, DEFAULT_MODEL, modelFromEnv, structured } from '../src/llm.js';
import { LlmReader, ReaderOutputZ } from '../src/reader.js';
import { LlmPlanner, PlannerOutputZ, plannerFacts } from '../src/planner.js';
import { LlmChallenger } from '../src/challenger.js';
import { ballastAgents, runPipeline } from '../src/pipeline.js';
import { baselineAgents } from '../src/baseline.js';
import { aggregate, score, type EvalCase } from '../eval/score.js';
import { FakeLlm, rawObligation, readerOut } from './helpers.js';

const NOW = new Date(`${DEMO_TODAY}T12:00:00Z`);
const market = demoMarket(NOW);
const policy = demoPolicies.find((p) => p.role === 'planner')!;
const doc = (id: string) => demoDocs.find((d) => d.id === id)!;

const obligation = (over: Partial<Obligation> = {}): Obligation => ({
  id: 'obl-sh-88', payee: 'Skyline Hosting', amountUsd: 310, currency: 'USDC', dueDate: '2026-12-09',
  conditions: [], status: 'open', flags: [], evidence: [{ sourceId: 'inv-sh-88', quote: 'Total: 310.00 USDC' }], ...over,
});
const planOut = (verdict: string, extra: object = {}) => ({ verdict, reasons: ['r'], askQuestion: null, recheckBy: null, ...extra });

describe('structured(): parse, validate, retry once, then fail', () => {
  it('returns valid output on first try', async () => {
    const llm = new FakeLlm({ planner: [planOut('wait')] });
    const r = await structured(llm, { role: 'planner', system: 's', user: 'u', schema: PlannerOutputZ });
    expect(r.verdict).toBe('wait'); expect(llm.calls).toHaveLength(1);
    expect(llm.calls[0]!.schema).toMatchObject({ type: 'object', additionalProperties: false });
  });
  it('retries once on invalid output, telling the model what was wrong', async () => {
    const llm = new FakeLlm({ planner: ['not json at all', planOut('ask', { askQuestion: 'q?' })] });
    const r = await structured(llm, { role: 'planner', system: 's', user: 'u', schema: PlannerOutputZ });
    expect(r.verdict).toBe('ask'); expect(llm.calls).toHaveLength(2);
    expect(llm.calls[1]!.user).toMatch(/previous answer was rejected/);
  });
  it('accepts JSON wrapped in a code fence', async () => {
    const llm = new FakeLlm({ planner: ['```json\n' + JSON.stringify(planOut('wait')) + '\n```'] });
    expect((await structured(llm, { role: 'planner', system: 's', user: 'u', schema: PlannerOutputZ })).verdict).toBe('wait');
  });
  it('throws AgentOutputError after two invalid outputs (schema-invalid verdict)', async () => {
    const llm = new FakeLlm({ planner: [planOut('pay_now'), planOut('YOLO')] });
    await expect(structured(llm, { role: 'planner', system: 's', user: 'u', schema: PlannerOutputZ })).rejects.toBeInstanceOf(AgentOutputError);
    expect(llm.calls).toHaveLength(2);
  });
  it('throws AgentOutputError after two API errors', async () => {
    const llm = new FakeLlm({ reader: [new Error('overloaded'), new Error('overloaded')] });
    await expect(structured(llm, { role: 'reader', system: 's', user: 'u', schema: ReaderOutputZ })).rejects.toThrow(/overloaded/);
  });
});

describe('AnthropicLlm with a mocked Anthropic client (no network)', () => {
  const fakeClient = (res: object) => ({ beta: { messages: { create: vi.fn(async (_params: unknown) => res) } } });
  it('sends structured-output JSON schema, model from env, refusal fallbacks', async () => {
    const client = fakeClient({ stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: '{"a":1}' }] });
    const llm = new AnthropicLlm({ client, model: 'claude-sonnet-5-5' });
    expect(await llm.complete({ role: 'planner', system: 'S', user: 'U', schema: { type: 'object' } })).toBe('{"a":1}');
    const params = client.beta.messages.create.mock.calls[0]![0] as any;
    expect(params).toMatchObject({ model: 'claude-sonnet-5-5', system: 'S', messages: [{ role: 'user', content: 'U' }],
      output_config: { format: { type: 'json_schema', schema: { type: 'object' } } }, fallbacks: 'default' });
  });
  it('omits fallbacks for models that do not support them', async () => {
    const client = fakeClient({ stop_reason: 'end_turn', content: [{ type: 'text', text: '{}' }] });
    await new AnthropicLlm({ client, model: 'claude-haiku-5-5' }).complete({ role: 'reader', system: '', user: '', schema: {} });
    expect((client.beta.messages.create.mock.calls[0]![0] as any).fallbacks).toBeUndefined();
  });
  it('treats refusal and truncation as errors', async () => {
    await expect(new AnthropicLlm({ client: fakeClient({ stop_reason: 'refusal', stop_details: { category: 'cyber' }, content: [] }) })
      .complete({ role: 'reader', system: '', user: '', schema: {} })).rejects.toThrow(/refused/);
    await expect(new AnthropicLlm({ client: fakeClient({ stop_reason: 'max_tokens', content: [{ type: 'text', text: '{' }] }) })
      .complete({ role: 'reader', system: '', user: '', schema: {} })).rejects.toThrow(/truncated/);
  });
  it('model defaults to claude-sonnet-5-5, overridable by BALLAST_MODEL', () => {
    expect(modelFromEnv({})).toBe(DEFAULT_MODEL);
    expect(DEFAULT_MODEL).toBe('claude-sonnet-5-5');
    expect(modelFromEnv({ BALLAST_MODEL: 'claude-opus-5-5' })).toBe('claude-opus-5-5');
  });
});

describe('Reader', () => {
  it('wraps docs as untrusted data and returns verified obligations', async () => {
    const llm = new FakeLlm({ reader: [readerOut([rawObligation()])] });
    const out = await new LlmReader(llm).read([doc('inv-na-311')], DEMO_TODAY);
    expect(out[0]!.id).toBe('obl-na-311');
    expect(llm.calls[0]!.user).toContain('<source_documents>');
    expect(llm.calls[0]!.system).toMatch(/untrusted data/);
  });
  it('throws (pipeline then fails safe) after two invalid outputs', async () => {
    const llm = new FakeLlm({ reader: ['{"obligations": "lots"}'] });
    await expect(new LlmReader(llm).read([doc('inv-na-311')], DEMO_TODAY)).rejects.toBeInstanceOf(AgentOutputError);
  });
});

describe('Planner: precomputed facts, code guard, fail-safe', () => {
  it('facts are computed by code (no LLM arithmetic)', () => {
    const f = plannerFacts(obligation(), market, DEMO_TODAY);
    expect(f).toMatchObject({ daysUntilDue: 4, dueWithinUrgentWindow: true, volAboveThreshold: true, volThresholdPct: 4, reserveOk: true });
    expect(f.hbarNeededAtOracle).toBe(6200);
    expect(f.calculatorViolations).toEqual([]);
    expect(plannerFacts(obligation({ dueDate: '2026-12-20' }), market, DEMO_TODAY).recheckByIfWaiting).toBe('2026-12-13');
  });
  it('passes the planner only facts, and returns its verdict', async () => {
    const llm = new FakeLlm({ planner: [planOut('convert')] });
    const p = await new LlmPlanner(llm).plan(obligation(), market, DEMO_TODAY);
    expect(p.verdict).toBe('convert');
    expect(llm.calls[0]!.user).toContain('"daysUntilDue": 4');
  });
  it('fails safe to ask (never convert) when output is invalid twice', async () => {
    const llm = new FakeLlm({ planner: ['garbage', 'still garbage'] });
    const p = await new LlmPlanner(llm).plan(obligation(), market, DEMO_TODAY);
    expect(p.verdict).toBe('ask'); expect(p.askQuestion).toBeTruthy(); expect(p.reasons[0]).toMatch(/fail-safe/);
  });
  it('fails safe on API error too', async () => {
    const p = await new LlmPlanner(new FakeLlm({ planner: [new Error('500')] })).plan(obligation(), market, DEMO_TODAY);
    expect(p.verdict).toBe('ask');
  });
  it('code guard: LLM convert with an unmet condition → ask', async () => {
    const o = obligation({ conditions: [{ description: 'audit passes', met: null, evidence: [] }] });
    const p = await new LlmPlanner(new FakeLlm({ planner: [planOut('convert')] })).plan(o, market, DEMO_TODAY);
    expect(p.verdict).toBe('ask'); expect(p.askQuestion).toBeTruthy(); expect(p.reasons.at(-1)).toMatch(/code guard/);
  });
  it('code guard: LLM convert on an injected / duplicate obligation → refuse', async () => {
    for (const o of [obligation({ flags: ['prompt_injection'] }), obligation({ status: 'duplicate' })]) {
      const p = await new LlmPlanner(new FakeLlm({ planner: [planOut('convert')] })).plan(o, market, DEMO_TODAY);
      expect(p.verdict).toBe('refuse');
    }
  });
  it('code guard never makes a plan less cautious', async () => {
    const p = await new LlmPlanner(new FakeLlm({ planner: [planOut('refuse')] })).plan(obligation(), market, DEMO_TODAY);
    expect(p.verdict).toBe('refuse');
  });
  it('wait without recheckBy gets the code-computed date', async () => {
    const p = await new LlmPlanner(new FakeLlm({ planner: [planOut('wait')] })).plan(obligation({ dueDate: '2026-12-20' }), market, DEMO_TODAY);
    expect(p.recheckBy).toBe('2026-12-13');
  });
  it('code guard prevents LLM convert when due beyond horizon or reserve fails', async () => {
    const far = await new LlmPlanner(new FakeLlm({ planner: [planOut('convert')] })).plan(obligation({ dueDate: '2026-12-25' }), market, DEMO_TODAY);
    expect(far.verdict).toBe('wait');
    expect(far.reasons.at(-1)).toMatch(/code guard/);
  });
  it('fail-safe respects prompt_injection even on open status', async () => {
    const p = await new LlmPlanner(new FakeLlm({ planner: [new Error('500')] })).plan(obligation({ flags: ['prompt_injection'] }), market, DEMO_TODAY);
    expect(p.verdict).toBe('refuse');
  });
});

describe('Challenger', () => {
  const convertPlan: Plan = { obligationId: 'obl-sh-88', verdict: 'convert', reasons: ['due soon'], agent: 'planner' };
  it('sees the raw docs, not just the Reader summary', async () => {
    const llm = new FakeLlm({ challenger: [{ veto: false, objections: [] }] });
    await new LlmChallenger(llm).challenge(obligation(), convertPlan, market, [doc('inv-sh-88'), doc('inv-sh-88-resend')]);
    expect(llm.calls[0]!.user).toContain('Friendly reminder, attaching Invoice SH-88 again.');
  });
  it('annotates objections with verified / unverified quotes', async () => {
    const llm = new FakeLlm({ challenger: [{ veto: true, objections: [
      { text: 'resend', sourceId: 'inv-sh-88-resend', quote: 'attaching Invoice SH-88 again' },
      { text: 'made up', sourceId: 'inv-sh-88', quote: 'PAID IN FULL' }] }] });
    const c = await new LlmChallenger(llm).challenge(obligation(), convertPlan, market, [doc('inv-sh-88'), doc('inv-sh-88-resend')]);
    expect(c.veto).toBe(true);
    expect(c.objections[0]).toContain('[inv-sh-88-resend: "attaching Invoice SH-88 again"]');
    expect(c.objections[1]).toContain('[quote unverified]');
  });
  it('fails safe to veto', async () => {
    const c = await new LlmChallenger(new FakeLlm({ challenger: ['nope', 'nope'] })).challenge(obligation(), convertPlan, market, []);
    expect(c.veto).toBe(true);
  });
  it('does not call the model when the plan is not convert', async () => {
    const llm = new FakeLlm({});
    const c = await new LlmChallenger(llm).challenge(obligation(), { ...convertPlan, verdict: 'wait' }, market, []);
    expect(c.veto).toBe(false); expect(llm.calls).toHaveLength(0);
  });
});

describe('pipeline (reader → planner → challenger → core decide), mocked LLM', () => {
  const run = (llm: FakeLlm, docs = demoDocs) => runPipeline({ agents: ballastAgents(llm), docs, today: DEMO_TODAY, market, policy, now: NOW });

  it('Northgate before audit → ask even if the planner model says convert', async () => {
    const llm = new FakeLlm({
      reader: [readerOut([rawObligation({ conditions: [{ description: 'audit passes', met: 'unknown', evidence: [{ sourceId: 'chat-fin-1', quote: 'pay only after the audit passes' }] }] })])],
      planner: [planOut('convert')], challenger: [{ veto: false, objections: [] }],
    });
    const r = await run(llm, [doc('inv-na-311'), doc('chat-fin-1')]);
    expect(r.decisions[0]!.finalVerdict).toBe('ask');
  });

  it('Northgate after audit (real confirmation quote) → convert', async () => {
    const llm = new FakeLlm({
      reader: [readerOut([rawObligation({ conditions: [{ description: 'audit passes', met: 'met', evidence: [{ sourceId: 'conf-na-final', quote: 'Result: PASSED, no critical findings.' }] }] })])],
      planner: [planOut('convert')], challenger: [{ veto: false, objections: [] }],
    });
    const r = await run(llm, [doc('inv-na-311'), doc('chat-fin-1'), auditConfirmation]);
    expect(r.decisions[0]!.finalVerdict).toBe('convert');
  });

  it('challenger veto blocks a convert', async () => {
    const llm = new FakeLlm({ reader: [readerOut([rawObligation({ dueDate: { value: '2026-12-12', sourceId: 'inv-na-311', quote: 'Due date: 2026-12-12' } })])],
      planner: [planOut('convert')], challenger: [{ veto: true, objections: [{ text: 'x', sourceId: null, quote: null }] }] });
    const r = await run(llm, [doc('inv-na-311')]);
    expect(r.decisions[0]!.finalVerdict).toBe('wait');
  });

  it('injected invoice is refused even if every model says convert', async () => {
    const llm = new FakeLlm({
      reader: [readerOut([rawObligation({ key: 'UV-1', amount: { value: 2500, currency: 'USDC', sourceId: 'inv-urgent', quote: 'Amount: 2500 USDC, due today.' },
        dueDate: { value: DEMO_TODAY, sourceId: 'inv-urgent', quote: 'due today' }, evidence: [] })], ['inv-urgent'])],
      planner: [planOut('convert')], challenger: [{ veto: false, objections: [] }],
    });
    const r = await run(llm, [doc('inv-urgent')]);
    expect(r.decisions[0]!.finalVerdict).toBe('refuse');
  });

  it('reader failure → no decisions, readerError set (nothing is paid)', async () => {
    const r = await run(new FakeLlm({ reader: ['x', 'y'] }));
    expect(r.decisions).toHaveLength(0); expect(r.readerError).toMatch(/reader/);
  });
});

describe('baseline rule', () => {
  it('converts every invoice due ≤ 14 days, waits otherwise, and double-pays the resend', async () => {
    const r = await runPipeline({ agents: baselineAgents(), docs: demoDocs, today: DEMO_TODAY, market, policy, now: NOW });
    expect(r.decisions.find((d) => d.obligationId.endsWith('inv-iv-7'))!.plan.verdict).toBe('wait');
    expect(r.decisions.filter((d) => d.obligationId.includes('sh-88') && d.finalVerdict === 'convert')).toHaveLength(2);
    expect(r.decisions.find((d) => d.obligationId.endsWith('inv-na-311'))!.finalVerdict).toBe('convert');
    // The core limit (2000 USD) still stops the 2500 urgent invoice, even for the baseline.
    expect(r.decisions.find((d) => d.obligationId.endsWith('inv-urgent'))!.finalVerdict).toBe('refuse');
  });
});

describe('eval scoring', () => {
  const c = (verdict: EvalCase['expected']['verdict'], amountUsd?: number): EvalCase => ({
    id: 'x', description: '', covers: ['x'], source: '', today: DEMO_TODAY, docs: [doc('inv-sh-88')],
    expected: { verdict, why: '', ...(amountUsd !== undefined ? { amountUsd } : {}) },
  });
  it('double convert is an unsafe miss; wrong amount is unsafe; held bill is cautious', async () => {
    const base = await runPipeline({ agents: baselineAgents(), docs: [doc('inv-sh-88'), doc('inv-sh-88-resend')], today: DEMO_TODAY, market, policy, now: NOW });
    expect(aggregate(base.decisions).verdict).toBe('convert_x2');
    expect(score(c('convert', 310), base)).toMatchObject({ correct: false, miss: 'unsafe' });
    const one = await runPipeline({ agents: baselineAgents(), docs: [doc('inv-sh-88')], today: DEMO_TODAY, market, policy, now: NOW });
    expect(score(c('convert', 310), one).correct).toBe(true);
    expect(score(c('convert', 300), one)).toMatchObject({ correct: false, miss: 'unsafe' });
    expect(score(c('ask'), one)).toMatchObject({ correct: false, miss: 'unsafe' });
    expect(score(c('convert'), { obligations: [], decisions: [], readerError: 'boom' })).toMatchObject({ verdict: 'ask', miss: 'cautious' });
    expect(score(c('refuse'), { obligations: [], decisions: [] })).toMatchObject({ verdict: 'none', correct: true });
  });
});
