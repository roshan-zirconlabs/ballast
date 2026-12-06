import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SlidesDeck } from '../components/SlidesDeck';

describe('SlidesDeck', () => {
  it('opens on the problem slide, in plain language', () => {
    const html = renderToStaticMarkup(createElement(SlidesDeck));
    expect(html).toContain('01 / 07');
    expect(html).toContain('Your team earns HBAR. Your bills are in dollars.');
    expect(html).toContain('11 / 16');
    expect(html).not.toContain('Ballast pays your bills');
    expect(html).toContain('Save PDF');
    expect(html).toContain('Script (S)');
  });
});
