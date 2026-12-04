/**
 * Encoders for the agent-related ENSIPs (see FACTS.md §5, §7).
 *  - ERC-7930 interoperable addresses (used by ENSIP-25 and ENSIP-31)
 *  - ENSIP-28 name-owned accounts (listing + EIP-712 consent proofs)
 *  - ENSIP-31 payment preferences
 *  - ENSIP-25 agent-registration key
 */
import {
  type Address,
  type Hex,
  concatHex,
  decodeAbiParameters,
  encodeAbiParameters,
  getAddress,
  numberToHex,
  recoverTypedDataAddress,
  size,
} from 'viem';

/**
 * ERC-7930 v1 for an EVM chain: 0x0001 | chainType 0x0000 | refLen | chainRef | addrLen | addr.
 * chainRef = chain id as minimal big-endian bytes; matches every example in ERC-7930,
 * ENSIP-25 and ENSIP-31 (chain 1 → `01`, Base 8453 → `2105`). `address` omitted = chain identifier.
 */
export function erc7930(chainId: number | bigint, address?: Address): Hex {
  const id = BigInt(chainId);
  if (id <= 0n) throw new Error('chainId must be positive');
  const ref = numberToHex(id);
  const refHex: Hex = ref.length % 2 ? `0x0${ref.slice(2)}` : ref;
  const refLen = numberToHex(size(refHex), { size: 1 });
  const addr = address ? getAddress(address).toLowerCase() as Hex : undefined;
  return concatHex(['0x0001', '0x0000', refLen, refHex, numberToHex(addr ? 20 : 0, { size: 1 }), ...(addr ? [addr] : [])]);
}

/** ENSIP-25 text key linking a name to an ERC-8004 registry entry. Value SHOULD be "1". */
export function agentRegistrationKey(registryChainId: number, registry: Address, agentId: bigint | string): string {
  const id = String(agentId);
  if (/[[\]]/.test(id)) throw new Error('agentId must not contain [ or ]');
  return `agent-registration[${erc7930(registryChainId, registry)}][${id}]`;
}

/** ENSIP-31 `payment-preference` value: concatenated ERC-7930 entries, most preferred first. */
export function paymentPreference(entries: { chainId: number; token?: Address }[]): Hex {
  if (entries.length === 0) return '0x';
  return concatHex(entries.map((e) => erc7930(e.chainId, e.token)));
}

// ---------------- ENSIP-28 ----------------

export const accountsKey = (chainId: number) => `accounts[${chainId}]`;
export const accountProofKey = (chainId: number, account: Address) => `accounts[${chainId}][${account.toLowerCase()}]`;

export function encodeAccountsList(accounts: Address[]): Hex {
  return encodeAbiParameters(accounts.map(() => ({ type: 'address' as const })), accounts);
}

export function decodeAccountsList(data: Hex): Address[] {
  if (data === '0x') return [];
  const n = (data.length - 2) / 64;
  if (!Number.isInteger(n)) throw new Error('accounts list is not a sequence of 32-byte words');
  return decodeAbiParameters(Array.from({ length: n }, () => ({ type: 'address' as const })), data) as Address[];
}

export function encodeAccountProof(expiresAt: bigint, signature: Hex): Hex {
  return encodeAbiParameters([{ type: 'uint256' }, { type: 'bytes' }], [expiresAt, signature]);
}

export function decodeAccountProof(data: Hex): { expiresAt: bigint; signature: Hex } {
  const [expiresAt, signature] = decodeAbiParameters([{ type: 'uint256' }, { type: 'bytes' }], data);
  return { expiresAt, signature };
}

/** EIP-712 typed data the listed account signs (https://docs.ens.domains/ensip/28). */
export function consentTypedData(p: { recordsChainId: number; node: Hex; accountChainId: number; account: Address; expiresAt: bigint }) {
  return {
    domain: { name: 'ENS Name Owned Accounts', version: '1', chainId: p.recordsChainId },
    types: {
      Consent: [
        { name: 'node', type: 'bytes32' },
        { name: 'accountChainId', type: 'uint256' },
        { name: 'account', type: 'address' },
        { name: 'expiresAt', type: 'uint256' },
      ],
    },
    primaryType: 'Consent' as const,
    message: { node: p.node, accountChainId: BigInt(p.accountChainId), account: p.account, expiresAt: p.expiresAt },
  };
}

const TWO_YEARS_SEC = 2n * 366n * 24n * 3600n;

/**
 * Verify an ENSIP-28 proof for an EOA-style account (ecrecover). Contract accounts need
 * ERC-1271 on the account's own chain, which this helper does not do: it returns false.
 */
export async function verifyAccountProof(p: {
  recordsChainId: number; node: Hex; accountChainId: number; account: Address; proof: Hex; nowSec: bigint;
}): Promise<boolean> {
  try {
    const { expiresAt, signature } = decodeAccountProof(p.proof);
    if (expiresAt === 0n || expiresAt <= p.nowSec || expiresAt > p.nowSec + TWO_YEARS_SEC) return false;
    if (signature === '0x') return false;
    const signer = await recoverTypedDataAddress({ ...consentTypedData({ ...p, expiresAt }), signature });
    return signer.toLowerCase() === p.account.toLowerCase();
  } catch {
    return false;
  }
}

// ---------------- Hedera helpers ----------------

/** Hedera "long-zero" EVM address for shard.realm.num (verified on-chain for token 0.0.5449, see FACTS.md §7). */
export function hederaLongZero(id: string): Address {
  const m = id.match(/^(\d+)\.(\d+)\.(\d+)$/);
  if (!m) throw new Error(`not a Hedera id: ${id}`);
  const [shard, realm, num] = [BigInt(m[1]!), BigInt(m[2]!), BigInt(m[3]!)];
  return concatHex([numberToHex(shard, { size: 4 }), numberToHex(realm, { size: 8 }), numberToHex(num, { size: 8 })]) as Address;
}
