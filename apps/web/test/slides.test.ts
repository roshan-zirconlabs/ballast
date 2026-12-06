import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SlidesDeck } from '../components/SlidesDeck';

describe('SlidesDeck', () => {
  it('renders opening problem contrast and presenter controls cleanly', () => {
    const html = renderToStaticMarkup(createElement(SlidesDeck));
    expect(html).toContain('01 / 06');
    expect(html).toContain('11 / 16 UNSAFE');
    expect(html).toContain('0 UNSAFE');
    expect(html).toContain('Save PDF');
    expect(html).toContain('Script (S)');
  });
});
