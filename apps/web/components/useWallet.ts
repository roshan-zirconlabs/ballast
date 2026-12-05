'use client';
import { useCallback, useEffect, useState } from 'react';
import type { Mode } from '@/lib/view';

/**
 * Wallet state machine (AGENTS.md §16):
 *   disconnected → connecting → connected | wrong_network | wrong_account | error
 * Mock mode uses a demo wallet (no WalletConnect, no keys anywhere in the browser).
 */
export type WalletState =
  | { s: 'disconnected' }
  | { s: 'connecting' }
  | { s: 'connected'; account: string; network: string }
  | { s: 'wrong_network'; account: string; network: string }
  | { s: 'wrong_account'; account: string; expected: string }
  | { s: 'unavailable'; reason: string }
  | { s: 'error'; message: string };

export interface DemoWalletFlags { wrongNetwork: boolean; rejectNext: boolean }

export function useWallet(mode: Mode, cfg: { projectIdSet: boolean; treasuryId: string | null }, flags: DemoWalletFlags) {
  const [state, setState] = useState<WalletState>(
    mode === 'live' && !cfg.projectIdSet
      ? { s: 'unavailable', reason: 'NEXT_PUBLIC_WC_PROJECT_ID is not set, so WalletConnect cannot start.' }
      : { s: 'disconnected' },
  );

  const classify = useCallback((account: string, network: string): WalletState => {
    if (network !== 'testnet') return { s: 'wrong_network', account, network };
    if (cfg.treasuryId && account !== cfg.treasuryId) return { s: 'wrong_account', account, expected: cfg.treasuryId };
    return { s: 'connected', account, network };
  }, [cfg.treasuryId]);

  useEffect(() => {
    if (mode !== 'live' || !cfg.projectIdSet) return;
    let active = true;
    let unsub: (() => void) | undefined;
    (async () => {
      try {
        const hp = await import('@/lib/wallet/hashpack');
        unsub = hp.onSessionChange((s) => {
          if (!active) return;
          setState(s ? classify(s.account, s.network) : { s: 'disconnected' });
        });
        const s = await hp.restore(process.env.NEXT_PUBLIC_WC_PROJECT_ID!);
        if (active && s) setState(classify(s.account, s.network));
      } catch {
        // Session restore is best-effort; user can still click Connect manually.
      }
    })();
    return () => { active = false; unsub?.(); };
  }, [mode, cfg.projectIdSet, classify]);

  const connect = useCallback(async () => {
    if (state.s === 'unavailable') return;
    setState({ s: 'connecting' });
    if (mode === 'mock') {
      await new Promise((r) => setTimeout(r, 600));
      setState(classify(cfg.treasuryId ?? '0.0.4812', flags.wrongNetwork ? 'mainnet' : 'testnet'));
      return;
    }
    try {
      const hp = await import('@/lib/wallet/hashpack');
      const s = await hp.connect(process.env.NEXT_PUBLIC_WC_PROJECT_ID!);
      setState(classify(s.account, s.network));
    } catch (e) {
      const hp = await import('@/lib/wallet/hashpack');
      setState(hp.isUserRejection(e) ? { s: 'disconnected' } : { s: 'error', message: e instanceof Error ? e.message : String(e) });
    }
  }, [mode, state.s, classify, cfg.treasuryId, flags.wrongNetwork]);

  const disconnect = useCallback(async () => {
    if (mode === 'live') await (await import('@/lib/wallet/hashpack')).disconnect();
    setState({ s: 'disconnected' });
  }, [mode]);

  /** Signs ScheduleSign in the wallet. Returns the tx id (live) or null (mock: server signs with the demo key). */
  const signSchedule = useCallback(async (txBase64: string | null): Promise<{ txId: string | null; account: string }> => {
    if (state.s !== 'connected') throw new Error('Wallet is not ready.');
    if (mode === 'mock') {
      await new Promise((r) => setTimeout(r, 700));
      if (flags.rejectNext) throw new Error('User rejected the request in the wallet (simulated).');
      return { txId: null, account: state.account };
    }
    if (!txBase64) throw new Error('Missing unsigned ScheduleSign transaction.');
    const hp = await import('@/lib/wallet/hashpack');
    return { txId: await hp.signSchedule(txBase64), account: state.account };
  }, [mode, state, flags.rejectNext]);

  return { state, connect, disconnect, signSchedule };
}

export const isRejection = (e: unknown) => /reject|denied|declin|cancel/i.test(e instanceof Error ? e.message : String(e));
