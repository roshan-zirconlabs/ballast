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

/** Wallet signs + executes ScheduleSign for `scheduleId`. Returns the tx id "0.0.x@s.n". */
export async function signSchedule(scheduleId: string): Promise<string> {
  if (!signer) throw new Error('Wallet is not connected.');
  const { ScheduleSignTransaction, ScheduleId } = await import('@hiero-ledger/sdk');
  const tx = await new ScheduleSignTransaction().setScheduleId(ScheduleId.fromString(scheduleId)).freezeWithSigner(signer);
  const res = await tx.executeWithSigner(signer);
  return res.transactionId.toString();
}

export function isUserRejection(e: unknown): boolean {
  const m = e instanceof Error ? e.message : String(e);
  return /reject|denied|declin|cancel/i.test(m);
}
