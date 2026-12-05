import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('node:fs/promises', () => ({
  readFile: vi.fn(),
}));

import { readFile } from 'node:fs/promises';
import { readBench } from '../lib/bench';

const mockReadFile = vi.mocked(readFile);

describe('readBench', () => {
  beforeEach(() => {
    mockReadFile.mockReset();
  });

  it('returns missing when the eval results file does not exist', async () => {
    mockReadFile.mockRejectedValueOnce(Object.assign(new Error('ENOENT'), { code: 'ENOENT' }));

    expect(await readBench()).toEqual({ state: 'missing' });
  });

  it('returns invalid when the eval results file is not valid JSON', async () => {
    mockReadFile.mockResolvedValueOnce('{not valid json');

    expect(await readBench()).toEqual({
      state: 'invalid',
      reason: 'results.json is not valid JSON.',
    });
  });

  it('never invents Ballast numbers when totals.ballast is null', async () => {
    mockReadFile.mockResolvedValueOnce(
      JSON.stringify({
        meta: { model: 'n/a (Ballast not run)', generatedAt: '2026-12-04T06:41:03.642Z' },
        totals: { baseline: { correct: 5, total: 16 }, ballast: null },
        cases: [
          {
            id: '01_northgate_before_audit',
            expected: { verdict: 'ask' },
            baseline: { score: { verdict: 'convert', correct: false } },
            ballast: null,
          },
        ],
      }),
    );

    const view = await readBench();
    expect(view.state).toBe('invalid');
    expect(view).not.toHaveProperty('ballast');
  });

  it('never invents Ballast numbers when summary ballast.correct is null', async () => {
    mockReadFile.mockResolvedValueOnce(
      JSON.stringify({
        ballast: { total: 16, correct: null },
        baseline: { total: 16, correct: 5 },
      }),
    );

    const view = await readBench();
    expect(view).toEqual({
      state: 'invalid',
      reason: 'Summary counts are missing.',
    });
  });

  it('parses case-level eval results when present', async () => {
    mockReadFile.mockResolvedValueOnce(
      JSON.stringify({
        model: 'claude-sonnet',
        ranAt: '2026-12-04T10:00:00Z',
        cases: [
          {
            id: 'northgate',
            category: 'Conditional',
            expected: 'ask',
            ballastVerdict: 'ask',
            baselineVerdict: 'convert',
          },
          {
            id: 'urgent',
            category: 'Security',
            expected: 'refuse',
            ballast: { verdict: 'wait' },
            baseline: { verdict: 'convert' },
          },
        ],
      }),
    );

    expect(await readBench()).toEqual({
      state: 'ok',
      total: 2,
      ballast: 1,
      baseline: 0,
      rows: [
        { label: 'Conditional', total: 1, ballast: 1, baseline: 0 },
        { label: 'Security', total: 1, ballast: 0, baseline: 0 },
      ],
      misses: ['urgent: expected refuse, Ballast said wait'],
      model: 'claude-sonnet',
      ranAt: '2026-12-04T10:00:00Z',
    });
  });

  it('parses summary-level eval results when present', async () => {
    mockReadFile.mockResolvedValueOnce(
      JSON.stringify({
        model: 'claude-sonnet',
        timestamp: '2026-12-04T11:00:00Z',
        ballast: { correct: 15, total: 16 },
        baseline: { correct: 5, total: 16 },
        categories: [{ label: 'Security', total: 4, ballast: 4, baseline: 0 }],
        misses: ['case-12'],
      }),
    );

    expect(await readBench()).toEqual({
      state: 'ok',
      total: 16,
      ballast: 15,
      baseline: 5,
      rows: [{ label: 'Security', total: 4, ballast: 4, baseline: 0 }],
      misses: ['case-12'],
      model: 'claude-sonnet',
      ranAt: '2026-12-04T11:00:00Z',
    });
  });

  it('parses the eval runner output shape (meta, covers, score.correct)', async () => {
    mockReadFile.mockResolvedValueOnce(
      JSON.stringify({
        meta: { generatedAt: '2026-12-04T13:45:01.520Z', chains: { reader: ['google:gemini-3.7-flash'], challenger: ['xai:grok-4.7'] } },
        totals: { baseline: { correct: 0, total: 2, unsafe: 2 }, ballast: { correct: 1, total: 2, unsafe: 0 } },
        cases: [
          {
            id: '01_northgate', covers: ['conditional payment'], expected: { verdict: 'ask' },
            baseline: { score: { verdict: 'convert', correct: false } },
            ballast: { score: { verdict: 'ask', correct: true } },
          },
          {
            id: '05_amended', covers: ['amended amount'], expected: { verdict: 'convert' },
            baseline: { score: { verdict: 'convert', correct: false } },
            ballast: { score: { verdict: 'convert', correct: false } },
          },
        ],
      }),
    );

    expect(await readBench()).toEqual({
      state: 'ok',
      total: 2,
      ballast: 1,
      baseline: 0,
      rows: [
        { label: 'Conditional payment', total: 1, ballast: 1, baseline: 0 },
        { label: 'Amended amount', total: 1, ballast: 0, baseline: 0 },
      ],
      misses: ['05_amended: expected convert, Ballast said convert'],
      model: 'reader gemini-3.7-flash · challenger grok-4.7',
      ranAt: '2026-12-04T13:45:01.520Z',
      unsafe: { ballast: 0, baseline: 2 },
    });
  });
});
