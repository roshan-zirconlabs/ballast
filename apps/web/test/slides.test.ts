import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SlidesDeck } from '../components/SlidesDeck';

describe('SlidesDeck', () => {
  it('opens on the problem slide without spoiling the solution', () => {
    const html = renderToStaticMarkup(createElement(SlidesDeck));
    expect(html).toContain('01 / 07');
    expect(html).toContain('Why most automated crypto bots online lose money.');
    expect(html).toContain('11 / 16 UNSAFE');
    expect(html).toContain('Save PDF');
    expect(html).toContain('Script (S)');
  });
});
