import { describe, expect, it } from 'vitest';
import { ContractFunctionSelector } from '@hashgraph/sdk';
import { SELECTORS, TESTNET } from '../src/constants.js';
import { loadConfig } from '../src/config.js';
import { decodeRoundData, decodeUintArray, encodeGetAmountsOut, entityToEvm } from '../src/evm.js';
import { mirrorTsToIso } from '../src/mirror.js';
import { word } from './helpers.js';

const sel = (s: ContractFunctionSelector) => Buffer.from(s._build()).toString('hex');

describe('evm helpers', () => {
  it('hard-coded selectors match keccak of the signatures', () => {
    expect(SELECTORS.getAmountsOut).toBe(sel(new ContractFunctionSelector('getAmountsOut').addUint256().addAddressArray()));
    expect(SELECTORS.latestRoundData).toBe(sel(new ContractFunctionSelector('latestRoundData')));
    expect(SELECTORS.getRoundData).toBe(sel(new ContractFunctionSelector('getRoundData').addUint80()));
    expect(SELECTORS.swapExactETHForTokens).toBe(
      sel(new ContractFunctionSelector('swapExactETHForTokens').addUint256().addAddressArray().addAddress().addUint256()),
    );
  });

  it('maps entity ids to long-zero addresses', () => {
    expect(entityToEvm('0.0.19264')).toBe('0x0000000000000000000000000000000000004b40');
    expect(entityToEvm('0.0.15058')).toBe('0x0000000000000000000000000000000000003ad2');
    expect(() => entityToEvm('abc')).toThrow();
  });

  it('encodes getAmountsOut exactly like the live call we verified', () => {
    const d = encodeGetAmountsOut(100_000_000n, [entityToEvm('0.0.15058'), entityToEvm('0.0.5449')]);
    expect(d).toBe('0xd06ca61f' + word(100_000_000n) + word(64n) + word(2n) + word(0x3ad2n) + word(0x1549n));
  });

  it('decodes uint[] and round data (incl. negative answer)', () => {
    expect(decodeUintArray('0x' + word(32n) + word(2n) + word(100_000_000n) + word(2_503_499n))).toEqual([100_000_000n, 2_503_499n]);
    const rd = decodeRoundData('0x' + word(5n) + word(-1n) + word(10n) + word(11n) + word(5n));
    expect(rd.answer).toBe(-1n);
    expect(rd.updatedAt).toBe(11n);
    expect(() => decodeRoundData('0x1234')).toThrow();
  });

  it('converts mirror timestamps', () => {
    expect(mirrorTsToIso('1796365977.339233508')).toBe(new Date(1796365977339).toISOString());
  });
});

describe('loadConfig', () => {
  const base = { HEDERA_OPERATOR_ID: '0.0.1001', HEDERA_OPERATOR_KEY: 'k', HEDERA_TREASURY_ID: '0.0.1002' };

  it('fills verified testnet defaults', () => {
    const c = loadConfig(base);
    expect(c.routerId).toBe(TESTNET.routerId);
    expect(c.usdcTokenId).toBe('0.0.5449');
    expect(c.chainlinkHbarUsd).toBe(TESTNET.chainlinkHbarUsd);
  });
  it('refuses mainnet', () => {
    expect(() => loadConfig({ ...base, HEDERA_NETWORK: 'mainnet' })).toThrow(/testnet/);
    expect(() => loadConfig({ ...base, MIRROR_NODE_URL: 'https://mainnet.mirrornode.hedera.com' })).toThrow(/testnet/);
  });
  it('reports missing vars by name and never echoes keys', () => {
    expect(() => loadConfig({ HEDERA_OPERATOR_KEY: 'secret-key-material' })).toThrow(/HEDERA_OPERATOR_ID, HEDERA_TREASURY_ID/);
    try { loadConfig({ HEDERA_OPERATOR_KEY: 'secret-key-material' }); } catch (e) { expect(String(e)).not.toContain('secret'); }
  });
  it('refuses operator == treasury', () => {
    expect(() => loadConfig({ ...base, HEDERA_TREASURY_ID: '0.0.1001' })).toThrow(/different/);
  });
});
