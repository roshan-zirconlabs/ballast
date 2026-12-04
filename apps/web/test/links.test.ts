import { afterEach, describe, expect, it, vi } from 'vitest';
import { txIdForUrl } from '../lib/links';

describe('txIdForUrl', () => {
  it('converts @ and . separators into the HashScan dash form', () => {
    expect(txIdForUrl('0.0.123@1796383062.092906524')).toBe('0.0.123-1796383062-092906524');
  });

  it('leaves an already-converted transaction id unchanged', () => {
    expect(txIdForUrl('0.0.123-1796383062-092906524')).toBe('0.0.123-1796383062-092906524');
  });

  it('leaves non-matching strings unchanged', () => {
    expect(txIdForUrl('mock@1796383062')).toBe('mock@1796383062');
  });
});

describe('hashscan and ens link builders', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('omits hrefs in mock mode', async () => {
    vi.stubEnv('BALLAST_MODE', 'mock');
    vi.resetModules();
    const { hashscan, ens } = await import('../lib/links');

    expect(hashscan.account('0.0.4812')).toEqual({ label: '0.0.4812', href: null });
    expect(hashscan.topic('0.0.500')).toEqual({ label: '0.0.500', href: null });
    expect(hashscan.schedule('0.0.900001')).toEqual({ label: '0.0.900001', href: null });
    expect(hashscan.tx('0.0.123@1796383062.092906524')).toEqual({
      label: '0.0.123@1796383062.092906524',
      href: null,
    });
    expect(ens.name('planner.ballast.eth')).toBeNull();
    expect(ens.tx(`0x${'a'.repeat(64)}`)).toEqual({ label: `0x${'a'.repeat(64)}`, href: null });
  });

  it('builds HashScan testnet and Sepolia ENS/Etherscan URLs in live mode', async () => {
    vi.stubEnv('BALLAST_MODE', 'live');
    vi.resetModules();
    const { hashscan, ens } = await import('../lib/links');

    expect(hashscan.account('0.0.4812', 'Treasury')).toEqual({
      label: 'Treasury',
      href: 'https://hashscan.io/testnet/account/0.0.4812',
    });
    expect(hashscan.topic('0.0.500')).toEqual({
      label: '0.0.500',
      href: 'https://hashscan.io/testnet/topic/0.0.500',
    });
    expect(hashscan.schedule('0.0.600')).toEqual({
      label: '0.0.600',
      href: 'https://hashscan.io/testnet/schedule/0.0.600',
    });
    expect(hashscan.tx('0.0.123@1796383062.092906524')).toEqual({
      label: '0.0.123@1796383062.092906524',
      href: 'https://hashscan.io/testnet/transaction/0.0.123-1796383062-092906524',
    });
    expect(hashscan.tx('0.0.123-1796383062-092906524')).toEqual({
      label: '0.0.123-1796383062-092906524',
      href: 'https://hashscan.io/testnet/transaction/0.0.123-1796383062-092906524',
    });
    expect(hashscan.topic('0.0.0-mock')).toEqual({ label: '0.0.0-mock', href: null });

    expect(ens.name('planner.ballast.eth')).toBe('https://sepolia.app.ens.domains/planner.ballast.eth');
    const txHash = `0x${'ab'.repeat(32)}`;
    expect(ens.tx(txHash)).toEqual({
      label: txHash,
      href: `https://sepolia.etherscan.io/tx/${txHash}`,
    });
    expect(ens.tx('mock-ens-tx')).toEqual({ label: 'mock-ens-tx', href: null });
  });
});
