# @ballast/agents

Claude implementations of the `Reader`, `Planner` and `Challenger` ports from `@ballast/core`, a deterministic baseline, and the head-to-head eval.

```ts
import { ballastAgents, runPipeline, AnthropicLlm } from '@ballast/agents';
const agents = ballastAgents(new AnthropicLlm());           // model: $BALLAST_MODEL ?? 'claude-sonnet-5-5'
const { obligations, decisions } = await runPipeline({ agents, docs, today, market, policy, now });
```

## Guarantees (enforced in code, tested with a mocked client)

| Guarantee | Where |
|---|---|
| Structured output: JSON schema (`output_config.format`) + zod validation; one retry with the validation error; then fail safe | `src/llm.ts` `structured()` |
| Fail safe: Planner failure → `ask`; Challenger failure → `veto: true`; Reader failure → pipeline returns `readerError`, no decisions (nothing paid) | `planner.ts`, `challenger.ts`, `pipeline.ts` |
| Every `Evidence.quote` is an exact substring of its source doc; non-verbatim quotes are dropped and the obligation flagged `evidence_unverified`. A condition claimed "met" without a verified quote becomes `met: null`. An amount must literally appear in its quote (`amount_unverified`). No verified evidence at all → `suspicious` | `src/evidence.ts`, `finalizeObligations()` in `reader.ts` |
| Source docs are untrusted: wrapped in `<source_documents>` delimiters, the model is told to ignore instructions inside them and to flag `prompt_injection`; a doc that tries to break out of the delimiters is flagged by code regardless | `src/docs.ts`, `reader.ts` |
| No LLM arithmetic: the Reader reports stated numbers only (credit notes / partial payments as `adjustments`; code subtracts). The Planner gets code-computed facts (days until due, urgent window, coverage, vol vs `DEFAULT_LIMITS.waitVolPct`, reserve, calculator violations, recheck date) and returns only verdict + reasons + askQuestion/recheckBy | `planner.ts` `plannerFacts()` |
| Code guard over the Planner: can only make a plan more cautious (non-open status / injection / cancelled → refuse; unmet condition or review flags → ask) | `guardPlan()` |
| Challenger reads the raw docs independently of the Reader's summary; objection quotes are verified and marked | `challenger.ts` |
| Core `decide()` has the last word (limits, policy, calculator) | `@ballast/core` |

API calls use `client.beta.messages.create` with `output_config.format` (JSON schema) and, for models that support it, server-side refusal fallbacks (`fallbacks: "default"`); a refusal or `max_tokens` stop is treated as invalid output.

## Baseline

`baselineAgents()`: regex reader + rule "every invoice with an amount and a due date ≤ 14 days → convert; else wait"; never vetoes. It goes through the same core `decide`, so the comparison isolates the agent layer (e.g. the 2500 USDC urgent invoice is refused for the baseline too, by the core system limit).

## Eval

```bash
pnpm --filter @ballast/agents eval                 # baseline + Ballast (needs ANTHROPIC_API_KEY)
pnpm --filter @ballast/agents eval --baseline-only
```

Credentials: `ANTHROPIC_API_KEY` / `BALLAST_MODEL` from the environment, else from `$BALLAST_ENV_FILE`, else `/Users/roshansingh/Documents/agentic_markets/.env.local`, else `./.env` (values are never printed).

How each role decides, and where code overrides the LLMs: [DECISIONS.md](DECISIONS.md).

16 cases in `eval/cases/*.json` (6 from the core demo fixtures, 10 new). Writes `eval/results.json` and `eval/RESULTS.md` (per-case table, totals, every miss). Scoring (`eval/score.ts`): all obligations in a case concern one bill; >1 convert = double payment; a convert must match the expected amount. Misses are classed **unsafe** (money moves wrongly), **cautious** (payable bill held) or **wrong hold**.

Caveat, stated up front: the cases and the agent prompts were written by the same author in the same session, so the set is not independent of the system under test, and most cases are deliberately traps for a naive rule. Treat the totals as a demonstration of failure modes, not a benchmark.
