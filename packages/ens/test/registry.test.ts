import { describe, expect, it } from 'vitest';
import type { AgentPolicy } from '@ballast/core';
import { privateKeyToAccount, generatePrivateKey } from 'viem/accounts';
import { namehash } from 'viem/ens';
import { EnsPolicyRegistry, readEnsData, verifyAgentSignature } from '../src/registry.js';
import { KEYS, textsToPolicy, policyToTexts } from '../src/records.js';
import { accountProofKey, accountsKey, consentTypedData, encodeAccountProof, hederaOwnedAccount } from '../src/standards.js';
import { FakeEns } from './fakeEns.js';

const PARENT = 'ballast-demo.eth';
const MANAGER = '0x00000000000000000000000000000000000000aa' as const;
const STRANGER = '0x00000000000000000000000000000000000000bb' as const;

function setup(opts: { ttl?: number; manager?: `0x${string}` } = {}) {
  const fake = new FakeEns(PARENT, MANAGER);
  let t = 1_700_000_000_000;
  const now = () => t;
  const { client, wallet } = fake.clients(opts.manager ?? MANAGER);
  const registry = new EnsPolicyRegistry({ client, wallet, parentName: PARENT, cacheTtlMs: opts.ttl ?? 10_000, now });
  return { fake, registry, client, advance: (ms: number) => { t += ms; } };
}

const plannerKey = generatePrivateKey();
const planner = privateKeyToAccount(plannerKey);
const policy = (p: Partial<AgentPolicy> = {}): AgentPolicy => ({
  ens: `planner.${PARENT}`, role: 'planner', status: 'active', maxUsdPerPlan: 2000, updatedAt: '2026-12-04T00:00:00.000Z', ...p,
});

describe('records', () => {
  it('round-trips a policy', () => {
    expect(textsToPolicy('planner', 'planner.x.eth', policyToTexts(policy({ ens: 'planner.x.eth' })))).toEqual(policy({ ens: 'planner.x.eth' }));
  });
  it.each([
    ['bad status', { [KEYS.status]: 'Active' }],
    ['empty status', { [KEYS.status]: '' }],
    ['negative max', { [KEYS.maxUsdPerPlan]: '-1' }],
    ['non-numeric max', { [KEYS.maxUsdPerPlan]: '1e3' }],
    ['role mismatch', { [KEYS.role]: 'reader' }],
    ['missing updatedAt', { [KEYS.updatedAt]: null }],
    ['invalid updatedAt', { [KEYS.updatedAt]: 'not-a-date' }],
  ])('rejects %s', (_n, patch) => {
    expect(textsToPolicy('planner', 'p', { ...policyToTexts(policy()), ...patch })).toBeNull();
  });
  it('refuses to write a negative cap', () => {
    expect(() => policyToTexts(policy({ maxUsdPerPlan: -5 }))).toThrow();
  });
});

describe('EnsPolicyRegistry', () => {
  it('writeAgent then get resolves the policy and signer from ENS', async () => {
    const { registry, fake } = setup();
    const hash = await registry.writeAgent({ policy: policy(), address: planner.address, description: 'Ballast planner', agentContext: 'ctx' });
    expect(hash).toMatch(/^0x[0-9a-f]{64}$/);
    expect(fake.txs).toHaveLength(1);
    expect(await registry.get('planner')).toEqual(policy({ ens: `planner.${PARENT}` }));
    const agent = await registry.resolve('planner');
    expect(agent?.address).toBe(planner.address);
    expect(fake.texts.size).toBe(1);
    const texts = fake.texts.get(namehash(`planner.${PARENT}`));
    expect(texts?.get(KEYS.description)).toBe('Ballast planner');
    expect(texts?.get(KEYS.agentContext)).toBe('ctx');
  });

  it('writeAgent stores an ENSIP-28 Hedera listing beside the policy', async () => {
    const { registry, fake } = setup();
    const expiresAt = 1_700_000_000n + 86_400n;
    const node = namehash(`planner.${PARENT}`);
    const signature = await planner.signTypedData(consentTypedData({
      recordsChainId: 11155111, node, accountChainId: 296, account: planner.address, expiresAt,
    }));
    await registry.writeAgent({
      policy: policy(),
      address: planner.address,
      ownedAccounts: [hederaOwnedAccount({ id: '0.0.1001', evmAddress: planner.address, expiresAt, signature })],
    });
    const stored = fake.data.get(node);
    expect(stored?.get(accountsKey(296))).toBeTruthy();
    expect(stored?.get(accountProofKey(296, planner.address))).toBe(encodeAccountProof(expiresAt, signature));
    expect((await registry.get('planner'))?.status).toBe('active');
  });

  it('readEnsData and resolveProfile verify ENSIP-5/26/28 records and return null on missing resolver', async () => {
    const { registry, client } = setup();
    const expiresAt = 1_700_000_000n + 86_400n;
    const node = namehash(`planner.${PARENT}`);
    const signature = await planner.signTypedData(consentTypedData({
      recordsChainId: 11155111, node, accountChainId: 296, account: planner.address, expiresAt,
    }));
    await registry.writeAgent({
      policy: policy(),
      address: planner.address,
      description: 'Planner',
      endpoints: { web: 'https://ballast-treasury.vercel.app' },
      ownedAccounts: [hederaOwnedAccount({ id: '0.0.1001', evmAddress: planner.address, expiresAt, signature })],
    });
    expect(await readEnsData(client, `planner.${PARENT}`, 'missing-key')).toBeNull();
    expect(await readEnsData(client, 'unregistered.other.eth', accountsKey(296))).toBeNull();
    const profile = await registry.resolveProfile('planner', { nowSec: 1_700_000_000n, recordsChainId: 11155111 });
    expect(profile).toMatchObject({
      description: 'Planner',
      manager: MANAGER,
      endpoints: { web: 'https://ballast-treasury.vercel.app' },
      ownedAccountChains: [296],
      hederaAccounts: [{ account: planner.address, verified: true }],
    });
  });

  it('missing records → null (fail closed)', async () => {
    const { registry } = setup();
    expect(await registry.get('reader')).toBeNull();
    expect(registry.lastError.get('reader')).toBeTruthy();
  });

  it('policy without addr record → null', async () => {
    const { registry } = setup();
    await registry.set(policy());
    expect(await registry.get('planner')).toBeNull();
  });

  it('RPC failure → null, even with an expired cached value', async () => {
    const { registry, fake, advance } = setup();
    await registry.writeAgent({ policy: policy(), address: planner.address });
    expect(await registry.get('planner')).not.toBeNull();
    fake.down = true;
    // within TTL the cached read is served
    expect(await registry.get('planner')).not.toBeNull();
    advance(10_001);
    expect(await registry.get('planner')).toBeNull();
    expect(registry.lastError.get('planner')).toBeTruthy();
  });

  it('name with no resolver → null', async () => {
    const fake = new FakeEns('other.eth', MANAGER);
    const { client } = fake.clients(MANAGER);
    const r = new EnsPolicyRegistry({ client, parentName: PARENT });
    expect(await r.get('planner')).toBeNull();
  });

  it('revoke flips status, keeps cap, and is visible immediately (cache invalidated)', async () => {
    const { registry } = setup();
    await registry.writeAgent({ policy: policy(), address: planner.address });
    expect((await registry.get('planner'))?.status).toBe('active');
    await registry.revoke('planner');
    const p = await registry.get('planner');
    expect(p?.status).toBe('revoked');
    expect(p?.maxUsdPerPlan).toBe(2000);
    await registry.reinstate('planner');
    expect((await registry.get('planner'))?.status).toBe('active');
  });

  it('another process sees a revoke after TTL', async () => {
    const { registry, fake, client, advance } = setup({ ttl: 5_000 });
    await registry.writeAgent({ policy: policy(), address: planner.address });
    let t = 0;
    const executor = new EnsPolicyRegistry({ client, parentName: PARENT, cacheTtlMs: 5_000, now: () => t });
    expect((await executor.get('planner'))?.status).toBe('active');
    await registry.revoke('planner');
    t += 5_000;
    advance(0);
    expect((await executor.get('planner'))?.status).toBe('revoked');
    expect(fake.txs).toHaveLength(2);
  });

  it('non-manager write is refused before sending', async () => {
    const { registry, fake } = setup({ manager: STRANGER });
    await expect(registry.revoke('planner')).rejects.toThrow(/refused the write/);
    expect(fake.txs).toHaveLength(0);
    expect(fake.calls).not.toContain('eth_sendTransaction');
    expect(fake.roleReads).toEqual([{ account: STRANGER, allowed: false }]);
  });

  it('a failed owner/manager read refuses the write without sending', async () => {
    const { registry, fake } = setup();
    fake.roleReadReverts = true;
    await expect(registry.revoke('planner')).rejects.toThrow(/refused the write/);
    expect(fake.txs).toHaveLength(0);
    expect(fake.calls).not.toContain('eth_sendTransaction');
  });

  it('read-only registry cannot write', async () => {
    const { client } = setup();
    const r = new EnsPolicyRegistry({ client, parentName: PARENT });
    await expect(r.revoke('planner')).rejects.toThrow(/read-only/);
  });

  it('rejects a policy whose ens does not match the parent', async () => {
    const { registry } = setup();
    await expect(registry.set(policy({ ens: 'planner.evil.eth' }))).rejects.toThrow(/does not match/);
  });

  it('buildCalls encodes DNS names, not namehashes', () => {
    const { registry } = setup();
    const [call] = registry.buildCalls('planner', { k: 'v' });
    // 7 'planner' 12 'ballast-demo' 3 'eth' 0
    expect(call).toContain('07706c616e6e6572');
  });
});

describe('signatures', () => {
  it('verifyAgentSignature accepts the ENS-resolved signer and rejects others', async () => {
    const { registry, client } = setup();
    await registry.writeAgent({ policy: policy(), address: planner.address });
    const msg = 'plan:0xabc';
    const good = await planner.signMessage({ message: msg });
    const bad = await privateKeyToAccount(generatePrivateKey()).signMessage({ message: msg });
    expect(await verifyAgentSignature(client, `planner.${PARENT}`, msg, good)).toBe(true);
    expect(await verifyAgentSignature(client, `planner.${PARENT}`, msg, bad)).toBe(false);
    expect(await verifyAgentSignature(client, `planner.${PARENT}`, 'tampered', good)).toBe(false);
    expect(await verifyAgentSignature(client, `reader.${PARENT}`, msg, good)).toBe(false);
    expect(await verifyAgentSignature(client, `planner.${PARENT}`, msg, '0xdead')).toBe(false);
  });

  it('verifyRoleSignature refuses a valid signature from a fired agent', async () => {
    const { registry } = setup();
    await registry.writeAgent({ policy: policy(), address: planner.address });
    const sig = await planner.signMessage({ message: 'm' });
    expect(await registry.verifyRoleSignature('planner', 'm', sig)).toBe(true);
    await registry.revoke('planner');
    expect(await registry.verifyRoleSignature('planner', 'm', sig)).toBe(false);
  });

  it('verifyAgentSignature returns false when RPC is down', async () => {
    const { registry, client, fake } = setup();
    await registry.writeAgent({ policy: policy(), address: planner.address });
    const sig = await planner.signMessage({ message: 'm' });
    fake.down = true;
    expect(await verifyAgentSignature(client, `planner.${PARENT}`, 'm', sig)).toBe(false);
  });
});
