/**
 * Explorer links. Mock ids never get a link (they are not on any chain).
 * HashScan route shapes: /testnet/{account|topic|schedule|transaction}/:id — checked in the
 * browser pane against hashscan.io; transaction ids use the "0.0.x-secs-nanos" form.
 */
import type { LinkRef } from './view';

const HASHSCAN = 'https://hashscan.io/testnet';
const ENS_APP = 'https://sepolia.app.ens.domains';
const SEPOLIA_SCAN = 'https://sepolia.etherscan.io';

/** Read lazily at call time so builds never bake BALLAST_MODE into static state. */
const isLive = () => process.env.BALLAST_MODE === 'live';
const isReal = (id: string | undefined | null): id is string => isLive() && !!id && /^0\.0\.\d+/.test(id) && !id.includes('mock');

/** "0.0.123@1700000000.123456789" → "0.0.123-1700000000-123456789" */
export function txIdForUrl(txId: string): string {
  const m = txId.match(/^(0\.0\.\d+)@(\d+)\.(\d+)$/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : txId;
}

export const hashscan = {
  account: (id: string, label = id): LinkRef => ({ label, href: isReal(id) ? `${HASHSCAN}/account/${id}` : null }),
  topic: (id: string, label = id): LinkRef => ({ label, href: isReal(id) ? `${HASHSCAN}/topic/${id}` : null }),
  schedule: (id: string, label = id): LinkRef => ({ label, href: isReal(id) ? `${HASHSCAN}/schedule/${id}` : null }),
  tx: (txId: string, label = txId): LinkRef => ({ label, href: isReal(txId) ? `${HASHSCAN}/transaction/${txIdForUrl(txId)}` : null }),
};

export const ens = {
  name: (name: string): string | null => (isLive() ? `${ENS_APP}/${name}` : null),
  tx: (hash: string, label = hash): LinkRef => ({ label, href: isLive() && /^0x[0-9a-f]{64}$/i.test(hash) ? `${SEPOLIA_SCAN}/tx/${hash}` : null }),
};

export const etherscan = {
  address: (addr: string, label = addr): LinkRef => ({
    label,
    href: isLive() && /^0x[0-9a-f]{40}$/i.test(addr) ? `${SEPOLIA_SCAN}/address/${addr}` : null,
  }),
};

/** Verified testnet artifacts documented in README.md (for judge verification in any mode). */
export const VERIFIED_PROOFS = {
  hedera: {
    topic: { label: '0.0.11727647', href: `${HASHSCAN}/topic/0.0.11727647` },
    schedule: { label: '0.0.11730623', href: `${HASHSCAN}/schedule/0.0.11730623` },
    swapTx: {
      label: '312.83 USDC swap tx',
      href: `${HASHSCAN}/transaction/0.0.11727646-1796398240-990307990`,
    },
  },
  ens: {
    parent: { label: 'ballast.eth', href: `${ENS_APP}/ballast.eth` },
    reader: { label: 'reader.ballast.eth', href: `${ENS_APP}/reader.ballast.eth` },
    challenger: { label: 'challenger.ballast.eth', href: `${ENS_APP}/challenger.ballast.eth` },
    planner: { label: 'planner.ballast.eth', href: `${ENS_APP}/planner.ballast.eth` },
    registerTx: {
      label: 'register tx',
      href: `${SEPOLIA_SCAN}/tx/0xb11f540fd93a7c5cb44b17fa9c1eb3ff710e2e76c3ef6fcbfea3be35e241d051`,
    },
  },
  bloxchain: {
    account: {
      label: '0x3984…152B',
      href: `${SEPOLIA_SCAN}/address/0x3984D5EA05883df7b1C0Dd3DD290632F5072152B`,
    },
    gate: {
      label: '0xa7d6…1cD8',
      href: `${SEPOLIA_SCAN}/address/0xa7d62828e26d23d32940959e243877B4a3901cD8`,
    },
    allowedFireTx: {
      label: 'Instant revokeAgent (allowed)',
      href: `${SEPOLIA_SCAN}/tx/0xbb78a9b2462fe2a83b4e908da4d990c25a114283a8b5e27494976eb9264cb53b`,
    },
    proposeTx: {
      label: 'setPolicy queued PENDING (24h timelock)',
      href: `${SEPOLIA_SCAN}/tx/0xb410637745b7ab1e0b30944f50074e2970e91ad98f90976c5caf86bcc2178eca`,
    },
    approveTx: {
      label: 'Owner approved (reinstated)',
      href: `${SEPOLIA_SCAN}/tx/0xa64494c014883d777cabb2aad5b06934891e35c4e7e33e834a1d095953553f93`,
    },
    rejected: [
      {
        code: 'TargetNotWhitelisted',
        desc: 'Non-allowlisted target rejected on-chain',
        href: `${SEPOLIA_SCAN}/tx/0xb2c18f7a3af27844b4c14f0da8d0888c91b939862980f4d3479095607290c152`,
      },
      {
        code: 'ResourceNotFound',
        desc: 'Raw setText(bytes,string,string) blocked',
        href: `${SEPOLIA_SCAN}/tx/0x505e1dee5ca4c3ef31b0c185426ed4df2e4efac6274b4260a8110e32bbbe7054`,
      },
      {
        code: 'NoPermission',
        desc: 'Agent self-approval rejected on-chain',
        href: `${SEPOLIA_SCAN}/tx/0x07c4406fe0976eef66cdc8f30ce5c67410f4cd28daef803c42461d48c1ff1290`,
      },
    ],
  },
} as const;
