import { describe, expect, it } from 'vitest';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { namehash } from 'viem/ens';
import { getAddress } from 'viem';
import {
  ACCOUNTS_CHAINS_KEY,
  AGENT_CONTEXT_KEY,
  HEDERA_CHAIN_ID,
  accountProofKey,
  accountsKey,
  agentEndpointKey,
  agentProfileTexts,
  consentTypedData,
  decodeAccountsList,
  encodeAccountsChains,
  hederaLongZero,
  hederaOwnedAccount,
  ownedAccountData,
  verifyAccountProof,
} from '../src/standards.js';

const NOW = 1_700_000_000n;
const NODE = namehash('planner.ballast-demo.eth');

describe('ENSIP-26', () => {
  it('encodes agent-context and agent-endpoint keys from the spec', () => {
    expect(AGENT_CONTEXT_KEY).toBe('agent-context');
    expect(agentEndpointKey('mcp')).toBe('agent-endpoint[mcp]');
    expect(agentEndpointKey('a2a')).toBe('agent-endpoint[a2a]');
    expect(agentEndpointKey('web')).toBe('agent-endpoint[web]');
    expect(agentProfileTexts({
      agentContext: 'ctx',
      endpoints: { web: 'https://agent.example/', mcp: 'ipfs://bafyexample' },
    })).toEqual({
      'agent-context': 'ctx',
      'agent-endpoint[web]': 'https://agent.example/',
      'agent-endpoint[mcp]': 'ipfs://bafyexample',
    });
  });

  it('rejects an endpoint that is not a URL', () => {
    expect(() => agentProfileTexts({ endpoints: { web: 'not a url' } })).toThrow(/URL/);
  });
});

describe('ENSIP-28', () => {
  it('lists a Hedera account on chain 296 with a consent proof', async () => {
    const signer = privateKeyToAccount(generatePrivateKey());
    const expiresAt = NOW + 30n * 24n * 3600n;
    const signature = await signer.signTypedData(consentTypedData({
      recordsChainId: 11155111,
      node: NODE,
      accountChainId: HEDERA_CHAIN_ID.testnet,
      account: signer.address,
      expiresAt,
    }));
    const listing = hederaOwnedAccount({ id: '0.0.1001', evmAddress: signer.address, expiresAt, signature });
    expect(listing.chainId).toBe(296);
    expect(listing.account).toBe(getAddress(signer.address));
    expect(hederaLongZero('0.0.5449')).toBe(getAddress('0x0000000000000000000000000000000000001549'));
    expect(hederaOwnedAccount({ id: '0.0.5449', expiresAt, signature }).account).toBe(hederaLongZero('0.0.5449'));

    const data = ownedAccountData([listing, listing]);
    expect(Object.keys(data).sort()).toEqual([
      ACCOUNTS_CHAINS_KEY,
      accountProofKey(296, signer.address),
      accountsKey(296),
    ].sort());
    expect(decodeAccountsList(data[accountsKey(296)]!)).toEqual([getAddress(signer.address)]);
    expect(data[ACCOUNTS_CHAINS_KEY]).toBe(encodeAccountsChains([296]));
    expect(await verifyAccountProof({
      recordsChainId: 11155111,
      node: NODE,
      accountChainId: 296,
      account: signer.address,
      proof: data[accountProofKey(296, signer.address)]!,
      nowSec: NOW,
    })).toBe(true);
  });

  it('rejects a proof signed by someone else, an expired proof, and a long-zero address', async () => {
    const signer = privateKeyToAccount(generatePrivateKey());
    const other = privateKeyToAccount(generatePrivateKey());
    const expiresAt = NOW + 3600n;
    const signature = await signer.signTypedData(consentTypedData({
      recordsChainId: 11155111, node: NODE, accountChainId: 296, account: signer.address, expiresAt,
    }));
    const proof = ownedAccountData([{ chainId: 296, account: signer.address, expiresAt, signature }])[accountProofKey(296, signer.address)]!;
    const base = { recordsChainId: 11155111, node: NODE, accountChainId: 296, proof, nowSec: NOW };
    expect(await verifyAccountProof({ ...base, account: other.address })).toBe(false);
    expect(await verifyAccountProof({ ...base, account: signer.address, nowSec: expiresAt })).toBe(false);
    expect(await verifyAccountProof({ ...base, account: signer.address, nowSec: NOW + 3n * 366n * 24n * 3600n })).toBe(false);
    expect(await verifyAccountProof({ ...base, account: hederaLongZero('0.0.1001') })).toBe(false);
  });
});
