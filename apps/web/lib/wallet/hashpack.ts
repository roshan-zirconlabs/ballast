'use client';
/**
 * HashPack (and any Hedera WalletConnect wallet) via @hashgraph/hedera-wallet-connect's
 * DAppConnector. Loaded lazily — the ~MBs of WalletConnect code only download when the user
 * clicks Connect in live mode.
 *
 * The browser never sees a private key: the wallet signs a ScheduleSignTransaction for the
 * schedule the server created, and executes it. We only report the resulting tx id back.
 */
import type { DAppConnector, DAppSigner } from '@hashgraph/hedera-wallet-connect';

export interface WalletSession {
  account: string;
  network: string; // "testnet" | "mainnet" | ...
}

let connector: DAppConnector | null = null;
let signer: DAppSigner | null = null;
const sessionListeners = new Set<(session: WalletSession | null) => void>();

export function onSessionChange(cb: (session: WalletSession | null) => void): () => void {
  sessionListeners.add(cb);
  return () => { sessionListeners.delete(cb); };
}

function notifySession() {
  signer = connector?.signers[0] ?? null;
  const s = signer ? sessionFrom(signer) : null;
  for (const cb of sessionListeners) cb(s);
}

/** Normalize "0.0.123-1700000000-000000001" → "0.0.123@1700000000.000000001". */
export function normalizeHederaTxId(txId: string): string {
  const m = txId.trim().match(/^(0\.0\.\d+)-(\d+)-(\d+)$/);
  return m ? `${m[1]}@${m[2]}.${m[3]}` : txId.trim();
}

async function getConnector(projectId: string): Promise<DAppConnector> {
  if (connector) return connector;
  const wc = await import('@hashgraph/hedera-wallet-connect');
  const { LedgerId } = await import('@hiero-ledger/sdk');
  const c = new wc.DAppConnector(
    {
      name: 'Ballast',
      description: 'Treasury desk: co-sign scheduled swaps',
      url: window.location.origin,
      icons: [`${window.location.origin}/icon.svg`],
    },
    LedgerId.TESTNET,
    projectId,
    Object.values(wc.HederaJsonRpcMethod),
    [wc.HederaSessionEvent.ChainChanged, wc.HederaSessionEvent.AccountsChanged],
    [wc.HederaChainId.Testnet],
  );
  await c.init({ logger: 'error' });
  const client = (c as unknown as { walletConnectClient?: { on(ev: string, fn: () => void): void } }).walletConnectClient;
  client?.on('session_update', notifySession);
  client?.on('session_delete', notifySession);
  connector = c;
  return c;
}

function sessionFrom(s: DAppSigner): WalletSession {
  return { account: s.getAccountId().toString(), network: s.getLedgerId().toString() };
}

/** Restores an existing WalletConnect session without opening the modal. */
export async function restore(projectId: string): Promise<WalletSession | null> {
  const c = await getConnector(projectId);
  signer = c.signers[0] ?? null;
  return signer ? sessionFrom(signer) : null;
}

export async function connect(projectId: string): Promise<WalletSession> {
  const c = await getConnector(projectId);
  await c.openModal();
  signer = c.signers[0] ?? null;
  if (!signer) throw new Error('The wallet connected without a Hedera account.');
  return sessionFrom(signer);
}

export async function disconnect(): Promise<void> {
  await connector?.disconnectAll().catch(() => undefined);
  signer = null;
}

/** Wallet signs + executes a server-built ScheduleSign (base64 TransactionList). Returns the tx id "0.0.x@s.n". */
export async function signSchedule(txBase64: string): Promise<string> {
  if (!connector || !signer) throw new Error('Wallet is not connected.');
  const { TransactionResponse } = await import('@hiero-ledger/sdk');
  const network = signer.getLedgerId().toString();
  const account = signer.getAccountId().toString();
  const res = await connector.signAndExecuteTransaction({
    signerAccountId: `hedera:${network}:${account}`,
    transactionList: txBase64,
  });
  const payload = (res && typeof res === 'object' && 'result' in res ? (res as { result: unknown }).result : res) as
    | { transactionId?: string; nodeId?: string; transactionHash?: string }
    | undefined;
  if (payload?.transactionId) {
    const normalized = normalizeHederaTxId(payload.transactionId);
    if (/^0\.0\.\d+@\d+\.\d+$/.test(normalized)) return normalized;
  }
  return normalizeHederaTxId(
    TransactionResponse.fromJSON(payload as Parameters<typeof TransactionResponse.fromJSON>[0]).transactionId.toString(),
  );
}

export function isUserRejection(e: unknown): boolean {
  const m = e instanceof Error ? e.message : String(e);
  return /reject|denied|declin|cancel/i.test(m);
}
