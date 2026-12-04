import { describe, expect, it } from 'vitest';
import { VIOLATION_TEXT, violationText } from '../lib/labels';

describe('violationText', () => {
  it('returns the mapped sentence for every key in VIOLATION_TEXT', () => {
    const keys = Object.keys(VIOLATION_TEXT);
    expect(keys.length).toBeGreaterThan(0);

    for (const key of keys) {
      const text = violationText(key);
      expect(text).toBe(VIOLATION_TEXT[key]);
      expect(text.length).toBeGreaterThan(0);
    }
  });

  it('returns an unknown key unchanged', () => {
    expect(violationText('unknown_violation_code')).toBe('unknown_violation_code');
  });
});
