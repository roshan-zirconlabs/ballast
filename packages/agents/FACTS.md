# Provider facts used by `@ballast/agents`

Every model ID, endpoint, structured-output field and price that the code relies on, with the official page it came from. Pages were read on **2026-12-04**. `ai.google.dev` now redirects (301) to `aistudio.google.com`, and `docs.x.ai` redirects to `docs.grok.com`; the redirect targets are cited.

Each row is labelled:
- **FACT**: read verbatim on the page.
- **SUMMARY**: from a part of a long page that was only read as a model summary; verify before relying on it.
- **INFERENCE**: our own reasoning, not stated on any page.

## Anthropic (Claude)

| Item | Value | Kind | Source |
|---|---|---|---|
| Model IDs (current, "Latest models" table) | `claude-sonnet-5-5`, `claude-opus-5-5`, `claude-haiku-5-5` | FACT | https://platform.claude.com/docs/en/about-claude/models/overview |
| Price / 1M tokens (in / out) | Sonnet 5.5 $2 / $10 · Opus 5.5 $4 / $20 · Haiku 5.5 $0.10 / $0.50 (prompts ≤ 100k tokens) | FACT | https://platform.claude.com/docs/en/about-claude/pricing |
| Structured output | `output_config.format = { type: "json_schema", schema }` on the Messages API; Sonnet/Opus/Haiku 5.5 listed as supported | FACT | https://platform.claude.com/docs/en/build-with-claude/structured-outputs |
| Schema limits | objects need `additionalProperties: false`; numeric/string constraints (`minimum`, `maxLength`, …) unsupported → we strip them and let zod enforce them | SUMMARY (verbatim only as a description of what the SDK helpers strip) | same page |
| SDK | `@anthropic-ai/sdk` (official); we call `client.beta.messages.create` with server-side refusal fallbacks (`fallbacks: "default"`, beta `server-side-fallback-2026-07-01`) on supported models | FACT (Anthropic skill reference shipped with Claude Code) | https://platform.claude.com/docs/en/build-with-claude/structured-outputs |

## Google Gemini

| Item | Value | Kind | Source |
|---|---|---|---|
| Recommended models | "For any new projects, use our latest models: Gemini 4 Hydrogen or 3.5 Flash-Lite." → default `gemini-4-hydrogen` | FACT | https://aistudio.google.com/docs/models |
| Other current IDs | `gemini-4-carbon` (strongest reasoning), `gemini-4-neon`, `gemini-3.8-flash` (Stable), `gemini-3.5-flash-lite` (Stable), `gemini-3.1-pro-preview` | FACT | https://aistudio.google.com/docs/models |
| Endpoint | `POST https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent` | FACT | https://aistudio.google.com/api-reference/generate-content/generate-content |
| Auth | Documented generateContent example passes `?key=`. We send the `x-goog-api-key` header instead, which the docs show on the same host for the Interactions endpoint, so the key never appears in URLs or logs | FACT (both forms shown) + INFERENCE (that the header works for generateContent) | https://aistudio.google.com/api-reference/generate-content , https://aistudio.google.com/docs/structured-output |
| Request body | `contents`, `systemInstruction` ("text only"), `generationConfig` (`maxOutputTokens`, `responseMimeType`, `responseJsonSchema`, `thinkingConfig`, …) | FACT | https://aistudio.google.com/api-reference/generate-content/generate-content |
| Structured output | `generationConfig.responseMimeType = "application/json"` + `generationConfig.responseJsonSchema` | FACT (field names) | same |
| Schema support | type arrays with `"null"`, `enum`, `required`, `additionalProperties`, `items` supported; `minLength` / `maxLength` stripped; `anyOf` not listed as supported (our schemas use no `anyOf`) | SUMMARY | https://aistudio.google.com/docs/structured-output |
| Structured output on `gemini-4-hydrogen` specifically | not confirmed on the pages read | — | — |
| Response | text at `candidates[].content.parts[].text`; `finishReason` ∈ STOP, MAX_TOKENS, SAFETY, RECITATION, PROHIBITED_CONTENT, …; `promptFeedback.blockReason`; `usageMetadata.{promptTokenCount, candidatesTokenCount, thoughtsTokenCount, totalTokenCount}` | FACT | https://aistudio.google.com/api-reference/generate-content |
| Price / 1M (in / out incl. thinking) | `gemini-4-hydrogen` $1.50 / $7.50 · `gemini-4-neon` $3 / $15 · `gemini-4-carbon` $4 / $20 · `gemini-3.5-flash-lite` $0.30 / $2.50 · `gemini-3.1-pro-preview` $2 / $12 (≤ 200k) | FACT | https://aistudio.google.com/docs/pricing |
| Thinking tokens billed as output | "Output price (including thinking tokens)"; we bill `candidatesTokenCount + thoughtsTokenCount` as output | FACT + INFERENCE (the sum) | https://aistudio.google.com/docs/pricing |
| SDK | none used: documented REST via `fetch` | — | — |

## xAI (Grok)

| Item | Value | Kind | Source |
|---|---|---|---|
| Flagship model | `grok-4.7` ("the most capable model we've built"); alias `grok-4.7-latest`; reasoning yes; "Structured outputs: Yes" | FACT | https://docs.grok.com/docs/models , https://docs.grok.com/developers/models/grok-4.7 |
| Other IDs | `grok-4.6`, `grok-4.5`, `grok-4.3`, `grok-4.20-0309-reasoning`, `grok-4.20-0309-non-reasoning` | FACT | https://docs.grok.com/docs/models |
| Endpoint | Responses API `POST https://api.x.ai/v1/responses`, header `Authorization: Bearer $XAI_API_KEY` | FACT | https://docs.grok.com/docs/api-reference |
| Request body | `model`, `input` (array of `{role: system/user/assistant, content}`), `max_output_tokens`, `text.format`, `reasoning.effort` | FACT | https://docs.grok.com/docs/api-reference |
| Structured output | `text.format = { type: "json_schema", name, schema, strict: true }` | FACT | https://docs.grok.com/docs/guides/structured-outputs |
| Schema support | enforces type, enum, anyOf, required, additionalProperties, string/number bounds; `additionalProperties` defaults to false when `properties` are declared | FACT | https://docs.grok.com/docs/guides/structured-outputs |
| Response | `output[]` items of `type: "message"` with content items `type: "output_text"`; `status` ∈ completed / in_progress / incomplete (+ `incomplete_details`); `usage.input_tokens`, `usage.output_tokens`, `usage.output_tokens_details.reasoning_tokens` | FACT | https://docs.grok.com/docs/api-reference |
| Usage-name inconsistency | One example on the same page uses `prompt_tokens` / `completion_tokens`; the adapter accepts both | FACT (the inconsistency) | https://docs.grok.com/docs/api-reference |
| Refusal / finish_reason | not stated → any response without `output_text` is treated as a failure (fail safe) | INFERENCE | — |
| Price / 1M (in / out, < 200k prompt) | `grok-4.7` $2.00 / $6.00 · `grok-4.6` $2.00 / $6.00 · `grok-4.3` $1.25 / $2.50 | FACT | https://docs.grok.com/docs/models |
| Reasoning tokens in `output_tokens` | not stated; we bill `output_tokens` as reported | INFERENCE | — |
| SDK | No official standalone TypeScript SDK named; docs show the OpenAI SDK with base URL, the Python `xai_sdk` and `@ai-sdk/xai`. We use the documented REST endpoint via `fetch` | FACT | https://docs.grok.com/docs/api-reference |

None of these defaults has been exercised against a live API from this repo yet: no provider key was available when this was written. The first live eval run is the real check, and an unsupported model or schema shows up there as a fail-safe in `eval/RESULTS.md`.
