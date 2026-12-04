import { describe, expect, it, vi, beforeEach } from 'vitest';
import { DEMO_TODAY, demoDocs, demoMarket, demoPolicies } from '@ballast/core';
import { GeminiLlm, XaiLlm, FallbackLlm, resetProviderGates } from '../src/providers.js';
import { agentsFromEnv, applyEnvText, roleChainsFromEnv, withEvalGeminiKey, ablationEnv } from '../src/config.js';
import { runPipeline } from '../src/pipeline.js';
import { rawObligation, readerOut } from './helpers.js';
import type { LlmRequest } from '../src/llm.js';

const KEY = 'super-secret-key-xyz';
const XKEY = 'xai-secret-key-xyz';
const NOW = new Date(`${DEMO_TODAY}T12:00:00Z`);

const req: LlmRequest = {
  role: 'planner',
  system: 'sys',
  user: 'user text',
  maxTokens: 100,
  schema: {
    type: 'object',
    $schema: 'https://json-schema.org/draft-07/schema',
    minLength: 2,
    uniqueItems: true,
    additionalProperties: false,
    required: ['a'],
    properties: { a: { type: 'string', maxLength: 4, pattern: '^a+$', description: 'keep' } },
  },
};

function jsonRes(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}
function geminiOk(text: string): Response {
  return jsonRes(200, { candidates: [{ finishReason: 'STOP', content: { parts: [{ thought: true, text: 'hidden' }, { text }] } }] });
}
function xaiOk(text: string): Response {
  return jsonRes(200, { choices: [{ finish_reason: 'stop', message: { content: text } }] });
}
function calls(fetch: ReturnType<typeof vi.fn>) {
  const call = fetch.mock.calls[0]!;
  const init = call[1] as RequestInit;
  return { url: String(call[0]), headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) };
}

beforeEach(() => resetProviderGates());

describe('GeminiLlm request shape and JSON extraction', () => {
  it('POSTs generateContent with x-goog-api-key and responseJsonSchema, stripping unsupported keywords', async () => {
    const fetch = vi.fn(async () => geminiOk('{"a":"1"}'));
    const llm = new GeminiLlm({ apiKey: KEY, model: 'gemini-3.7-flash', fetch, pauseMs: 0, timeoutMs: 1000 });
    expect(await llm.complete(req)).toBe('{"a":"1"}');
    const { url, headers, body } = calls(fetch);
    expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.7-flash:generateContent');
    expect(url).not.toContain(KEY);
    expect(headers['x-goog-api-key']).toBe(KEY);
    expect(headers.authorization).toBeUndefined();
    expect(body).toMatchObject({
      systemInstruction: { parts: [{ text: 'sys' }] },
      contents: [{ role: 'user', parts: [{ text: 'user text' }] }],
      generationConfig: { responseMimeType: 'application/json', maxOutputTokens: 100 },
    });
    expect(body.generationConfig.responseJsonSchema).toEqual({
      type: 'object', additionalProperties: false, required: ['a'],
      properties: { a: { type: 'string', description: 'keep' } },
    });
    expect(JSON.stringify(body)).not.toMatch(/minLength|maxLength|pattern|uniqueItems|\$schema/);
  });

  it('extracts JSON from a fenced Gemini part and ignores thought text', async () => {
    const fetch = vi.fn(async () => geminiOk('```json\n{"a":"1"}\n```'));
    const llm = new GeminiLlm({ apiKey: KEY, model: 'gemini-3.5-flash', fetch, pauseMs: 0, timeoutMs: 1000 });
    expect(await llm.complete(req)).toBe('{"a":"1"}');
  });

  it('times out a hung request and names provider and model, not the key', async () => {
    const fetch = vi.fn((_url: string, init?: RequestInit) => new Promise<Response>((_res, rej) => {
      init?.signal?.addEventListener('abort', () => rej(Object.assign(new Error(`aborted ${KEY}`), { name: 'AbortError' })));
    }));
    const llm = new GeminiLlm({ apiKey: KEY, model: 'gemini-3.7-flash', fetch, pauseMs: 0, timeoutMs: 30 });
    const err = await llm.complete(req).then(() => { throw new Error('should have timed out'); }, (e) => e as Error);
    expect(err.message).toMatch(/google/);
    expect(err.message).toMatch(/gemini-3.7-flash/);
    expect(err.message).toMatch(/timeout/);
    expect(err.message).not.toContain(KEY);
  });

  it('does not abort a request that finishes immediately when timeout is left at the default', async () => {
    const fetch = vi.fn(async (_url: string, init?: RequestInit) => {
      expect(init?.signal?.aborted).toBe(false);
      return geminiOk('{"a":"1"}');
    });
    await new GeminiLlm({ apiKey: KEY, model: 'gemini-3.7-flash', fetch, pauseMs: 0 }).complete(req);
  });
});

describe('XaiLlm request shape and JSON extraction', () => {
  it('POSTs chat completions with bearer auth and strict json_schema', async () => {
    const fetch = vi.fn(async () => xaiOk('{"a":"1"}'));
    const llm = new XaiLlm({ apiKey: XKEY, model: 'grok-4.7', fetch, pauseMs: 0, timeoutMs: 1000 });
    expect(await llm.complete(req)).toBe('{"a":"1"}');
    const { url, headers, body } = calls(fetch);
    expect(url).toBe('https://api.x.ai/v1/chat/completions');
    expect(url).not.toContain(XKEY);
    expect(headers.authorization).toBe(`Bearer ${XKEY}`);
    expect(body).toMatchObject({
      model: 'grok-4.7',
      messages: [{ role: 'system', content: 'sys' }, { role: 'user', content: 'user text' }],
      max_tokens: 100,
      response_format: { type: 'json_schema', json_schema: { name: 'planner', strict: true, schema: req.schema } },
    });
  });

  it('extracts JSON from message content that has a preamble', async () => {
    const fetch = vi.fn(async () => xaiOk('here you go\n{"a":"1"}\n'));
    const llm = new XaiLlm({ apiKey: XKEY, model: 'grok-4.6', fetch, pauseMs: 0, timeoutMs: 1000 });
    expect(await llm.complete(req)).toBe('{"a":"1"}');
  });
});

describe('FallbackLlm', () => {
  function chain(fetch: ReturnType<typeof vi.fn>, pauseMs = 0) {
    return new FallbackLlm([
      new GeminiLlm({ apiKey: KEY, model: 'gemini-3.7-flash', fetch, pauseMs, timeoutMs: 40 }),
      new GeminiLlm({ apiKey: KEY, model: 'gemini-3.5-flash', fetch, pauseMs, timeoutMs: 1000 }),
    ]);
  }

  it('falls back on HTTP 429 and records the provider:model that answered', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(jsonRes(429, { error: { message: `slow ${KEY}` } }))
      .mockResolvedValueOnce(geminiOk('{"a":"1"}'));
    const llm = chain(fetch);
    expect(await llm.complete(req)).toBe('{"a":"1"}');
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(llm.answeredBy).toBe('google:gemini-3.5-flash');
  });

  it('falls back on HTTP 503', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(jsonRes(503, { error: { message: 'unavailable' } }))
      .mockResolvedValueOnce(geminiOk('{"a":"1"}'));
    expect(await chain(fetch).complete(req)).toBe('{"a":"1"}');
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('falls back on timeout', async () => {
    const fetch = vi.fn((_url: string, init?: RequestInit) => {
      if (fetch.mock.calls.length === 1) {
        return new Promise<Response>((_res, rej) => {
          init?.signal?.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' })));
        });
      }
      return Promise.resolve(geminiOk('{"a":"1"}'));
    });
    const llm = chain(fetch);
    expect(await llm.complete(req)).toBe('{"a":"1"}');
    expect(llm.answeredBy).toBe('google:gemini-3.5-flash');
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('falls back on a network error', async () => {
    const fetch = vi.fn()
      .mockRejectedValueOnce(new TypeError(`fetch failed ${KEY}`))
      .mockResolvedValueOnce(geminiOk('{"a":"1"}'));
    expect(await chain(fetch).complete(req)).toBe('{"a":"1"}');
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  // regression (2026-12-04): xAI answers 402 "personal-team-blocked:spending-limit" when out of credit;
  // the challenger must move on to the next provider instead of failing the decision.
  it('falls back on HTTP 402 (provider account out of credit)', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(jsonRes(402, { code: 'personal-team-blocked:spending-limit', error: 'out of credits' }))
      .mockResolvedValueOnce(geminiOk('{"a":"1"}'));
    const llm = chain(fetch);
    expect(await llm.complete(req)).toBe('{"a":"1"}');
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('does not fall back on HTTP 400', async () => {
    const fetch = vi.fn().mockResolvedValue(jsonRes(400, { error: { message: `bad schema ${KEY}` } }));
    const err = await chain(fetch).complete(req).then(() => { throw new Error('should have failed'); }, (e) => e as Error);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(err.message).toMatch(/google/);
    expect(err.message).toMatch(/gemini-3.7-flash/);
    expect(err.message).toMatch(/HTTP 400/);
    expect(err.message).not.toContain(KEY);
    expect(err.message).toContain('[redacted]');
  });

  it('pauses before the next request to the same provider after a 429', async () => {
    const times: number[] = [];
    const fetch = vi.fn(async () => {
      times.push(Date.now());
      if (times.length === 1) return jsonRes(429, { error: { message: 'slow' } });
      return geminiOk('{"a":"1"}');
    });
    await chain(fetch, 80).complete(req);
    expect(times[1]! - times[0]!).toBeGreaterThanOrEqual(60);
  });

  it('allows only one in-flight request per provider', async () => {
    let inFlight = 0;
    let max = 0;
    const fetch = vi.fn(async () => {
      inFlight++;
      max = Math.max(max, inFlight);
      await new Promise((r) => setTimeout(r, 40));
      inFlight--;
      return geminiOk('{"a":"1"}');
    });
    const a = new GeminiLlm({ apiKey: KEY, model: 'gemini-3.7-flash', fetch, pauseMs: 0, timeoutMs: 1000 });
    const b = new GeminiLlm({ apiKey: KEY, model: 'gemini-3.5-flash', fetch, pauseMs: 0, timeoutMs: 1000 });
    await Promise.all([a.complete(req), b.complete(req)]);
    expect(max).toBe(1);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});

describe('errors and logs never contain the API key', () => {
  it('redacts the key from an HTTP error and does not log it', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const fetch = vi.fn(async () => jsonRes(500, { error: { message: `upstream saw ${XKEY}` } }));
    try {
      const err = await new XaiLlm({ apiKey: XKEY, model: 'grok-4.7', fetch, pauseMs: 0, timeoutMs: 1000 })
        .complete({ ...req, role: 'challenger' })
        .then(() => { throw new Error('should have failed'); }, (e) => e as Error);
      expect(err.message).toMatch(/xai/);
      expect(err.message).toMatch(/grok-4\.7/);
      expect(err.message).toMatch(/HTTP 500/);
      expect(err.message).toContain('[redacted]');
      expect(err.message).not.toContain(XKEY);
      expect(err.message).not.toContain(KEY);
      const logged = [warn, errSpy, log].flatMap((s) => s.mock.calls.map((c) => c.map(String).join(' '))).join('\n');
      expect(logged).not.toContain(KEY);
      expect(logged).not.toContain(XKEY);
    } finally {
      warn.mockRestore(); errSpy.mockRestore(); log.mockRestore();
    }
  });
});

describe('role model env', () => {
  it('uses the documented defaults and drops entries whose key is missing', () => {
    expect(roleChainsFromEnv({ GEMINI_API_KEY: 'g', XAI_API_KEY: 'x' })).toEqual({
      reader: ['google:gemini-3.7-flash', 'google:gemini-3.5-flash', 'google:gemini-3.5-flash-lite', 'xai:grok-4.7'],
      planner: ['google:gemini-3.5-flash', 'google:gemini-3.5-flash-lite', 'xai:grok-4.6'],
      challenger: ['xai:grok-4.7', 'xai:grok-4.6', 'google:gemini-3.5-flash-lite'],
    });
    expect(roleChainsFromEnv({
      XAI_API_KEY: 'x',
      BALLAST_READER_MODEL: 'google:gemini-3.7-flash, xai:grok-4.7',
      BALLAST_PLANNER_MODEL: 'google:gemini-3.5-flash,xai:grok-4.6',
      BALLAST_CHALLENGER_MODEL: 'xai:grok-4.7',
    })).toEqual({
      reader: ['xai:grok-4.7'],
      planner: ['xai:grok-4.6'],
      challenger: ['xai:grok-4.7'],
    });
  });

  it('throws a clear error, without the key, when a role has no client', () => {
    expect(() => agentsFromEnv({
      XAI_API_KEY: XKEY,
      BALLAST_READER_MODEL: 'google:gemini-3.5-flash',
      BALLAST_PLANNER_MODEL: 'xai:grok-4.6',
      BALLAST_CHALLENGER_MODEL: 'xai:grok-4.7',
    })).toThrow(/reader: no LLM client/);
    try {
      agentsFromEnv({ GEMINI_API_KEY: KEY, BALLAST_READER_MODEL: 'google:gemini-3.5-flash', BALLAST_PLANNER_MODEL: 'xai:grok-4.6', BALLAST_CHALLENGER_MODEL: 'xai:grok-4.7' });
      throw new Error('should have thrown');
    } catch (e) {
      expect(e).toBeInstanceOf(Error);
      expect((e as Error).message).toMatch(/planner: no LLM client/);
      expect((e as Error).message).not.toContain(KEY);
    }
  });

  it('warns when the challenger first choice is the same provider as the planner first choice, naming both', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      agentsFromEnv({
        GEMINI_API_KEY: KEY,
        XAI_API_KEY: XKEY,
        BALLAST_READER_MODEL: 'xai:grok-4.7',
        BALLAST_PLANNER_MODEL: 'google:gemini-3.5-flash,xai:grok-4.6',
        BALLAST_CHALLENGER_MODEL: 'google:gemini-3.7-flash',
      });
      const msg = warn.mock.calls.map((c) => c.map(String).join(' ')).join('\n');
      expect(msg).toMatch(/google:gemini-3\.5-flash/);
      expect(msg).toMatch(/google:gemini-3\.7-flash/);
      expect(msg).toMatch(/challenger/);
      expect(msg).toMatch(/planner/);
      expect(msg).not.toContain(KEY);
      expect(msg).not.toContain(XKEY);
      warn.mockClear();
      agentsFromEnv({ GEMINI_API_KEY: 'g', XAI_API_KEY: 'x' });
      expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  it('warns on the first surviving choice when an earlier entry was dropped for a missing key', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      agentsFromEnv({
        XAI_API_KEY: XKEY,
        BALLAST_READER_MODEL: 'xai:grok-4.7',
        BALLAST_PLANNER_MODEL: 'google:gemini-3.5-flash,xai:grok-4.6',
        BALLAST_CHALLENGER_MODEL: 'xai:grok-4.7',
      });
      const msg = warn.mock.calls.map((c) => c.map(String).join(' ')).join('\n');
      expect(msg).toMatch(/xai:grok-4\.6/);
      expect(msg).toMatch(/xai:grok-4\.7/);
      expect(msg).not.toContain(XKEY);
    } finally {
      warn.mockRestore();
    }
  });
});

describe('eval env helpers', () => {
  it('loads listed keys from text, keeps values already set, and ignores others', () => {
    const target: Record<string, string | undefined> = { ANTHROPIC_API_KEY: 'already' };
    applyEnvText(`
# comment
export GEMINI_API_KEY="g-from-file"
GEMINI_EVAL_API_KEY=eval-from-file
XAI_API_KEY=x-from-file
BALLAST_READER_MODEL=google:gemini-3.5-flash
BALLAST_PLANNER_MODEL=xai:grok-4.6
BALLAST_CHALLENGER_MODEL=xai:grok-4.7
ANTHROPIC_API_KEY=should-not-override
UNRELATED=nope
`, target);
    expect(target).toEqual({
      ANTHROPIC_API_KEY: 'already',
      GEMINI_API_KEY: 'g-from-file',
      GEMINI_EVAL_API_KEY: 'eval-from-file',
      XAI_API_KEY: 'x-from-file',
      BALLAST_READER_MODEL: 'google:gemini-3.5-flash',
      BALLAST_PLANNER_MODEL: 'xai:grok-4.6',
      BALLAST_CHALLENGER_MODEL: 'xai:grok-4.7',
    });
  });

  it('uses GEMINI_EVAL_API_KEY instead of GEMINI_API_KEY for the request header', async () => {
    const fetch = vi.fn(async () => geminiOk('{"a":"1"}'));
    const env = withEvalGeminiKey({ GEMINI_API_KEY: 'live-key-aaa', GEMINI_EVAL_API_KEY: 'eval-key-bbb' });
    const agents = agentsFromEnv({
      ...env,
      XAI_API_KEY: 'x',
      BALLAST_READER_MODEL: 'google:gemini-3.5-flash',
      BALLAST_PLANNER_MODEL: 'xai:grok-4.6',
      BALLAST_CHALLENGER_MODEL: 'xai:grok-4.7',
    }, { fetch, pauseMs: 0, timeoutMs: 1000 });
    await agents.reader.read([], DEMO_TODAY).catch(() => {});
    const { headers } = calls(fetch);
    expect(headers['x-goog-api-key']).toBe('eval-key-bbb');
    expect(JSON.stringify(fetch.mock.calls)).not.toContain('live-key-aaa');
  });

  it('ablation puts every role on the reader chain', () => {
    expect(ablationEnv({ BALLAST_READER_MODEL: 'xai:grok-4.7,google:gemini-3.5-flash', GEMINI_API_KEY: 'g' })).toMatchObject({
      BALLAST_READER_MODEL: 'xai:grok-4.7,google:gemini-3.5-flash',
      BALLAST_PLANNER_MODEL: 'xai:grok-4.7,google:gemini-3.5-flash',
      BALLAST_CHALLENGER_MODEL: 'xai:grok-4.7,google:gemini-3.5-flash',
    });
    const unset = ablationEnv({});
    expect(unset.BALLAST_READER_MODEL).toBe('google:gemini-3.7-flash,google:gemini-3.5-flash,google:gemini-3.5-flash-lite,xai:grok-4.7');
    expect(unset.BALLAST_PLANNER_MODEL).toBe(unset.BALLAST_READER_MODEL);
    expect(unset.BALLAST_CHALLENGER_MODEL).toBe(unset.BALLAST_READER_MODEL);
  });
});

describe('pipeline provenance', () => {
  it('records provider:model for reader, planner and challenger per obligation', async () => {
    const readerPayload = JSON.stringify(readerOut([rawObligation()]));
    const plannerPayload = JSON.stringify({ verdict: 'convert', reasons: ['due soon'], askQuestion: null, recheckBy: null });
    const challengerPayload = JSON.stringify({ veto: false, objections: [] });
    const fetch = vi.fn(async (url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      const user = body.contents?.[0]?.parts?.[0]?.text ?? body.messages?.at(-1)?.content ?? '';
      if (String(url).includes('generativelanguage')) {
        return geminiOk(String(user).includes('FACTS') ? plannerPayload : readerPayload);
      }
      return xaiOk(challengerPayload);
    });
    const agents = agentsFromEnv({
      GEMINI_API_KEY: 'g',
      XAI_API_KEY: 'x',
      BALLAST_READER_MODEL: 'google:gemini-3.7-flash',
      BALLAST_PLANNER_MODEL: 'google:gemini-3.5-flash',
      BALLAST_CHALLENGER_MODEL: 'xai:grok-4.7',
    }, { fetch, pauseMs: 0, timeoutMs: 1000 });
    const doc = demoDocs.find((d) => d.id === 'inv-na-311')!;
    const r = await runPipeline({
      agents, docs: [doc], today: DEMO_TODAY, market: demoMarket(NOW),
      policy: demoPolicies.find((p) => p.role === 'planner') ?? null, now: NOW,
    });
    expect(r.provenance?.['obl-na-311']).toEqual({
      reader: 'google:gemini-3.7-flash',
      planner: 'google:gemini-3.5-flash',
      challenger: 'xai:grok-4.7',
    });
  });
});
