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
