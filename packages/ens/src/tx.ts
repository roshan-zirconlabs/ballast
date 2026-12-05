import {
  type Account,
  type Address,
  type Chain,
  type Client,
  type Hash,
  type Hex,
  type Log,
  type Transport,
  BaseError,
} from 'viem';
import { call, sendTransaction, waitForTransactionReceipt } from 'viem/actions';

export interface TxRequest {
  to: Address;
  data: Hex;
  /** human label for logs, e.g. "planner: write records" */
  label: string;
}

export interface TxResult {
  hash: Hash;
  logs: Log[];
}

/**
 * Who sends manager transactions. The default is an EOA (`eoaSender`); a governed smart
 * account (e.g. a Bloxchain-managed account) can implement this instead. Nothing in the
 * read path depends on the manager being an EOA.
 */
export interface TxSender {
  address: Address;
  send(tx: TxRequest): Promise<TxResult>;
}

function firstLine(err: unknown): string {
  if (err instanceof BaseError) return err.shortMessage;
  return err instanceof Error ? err.message.split('\n')[0]! : String(err);
}

export function eoaSender(
  client: Client<Transport, Chain | undefined>,
  wallet: Client<Transport, Chain | undefined, Account>,
  opts: { log?: (s: string) => void } = {},
): TxSender {
  return {
    address: wallet.account.address,
    async send(tx) {
      // Simulate first: an unauthorised write reverts here, before any gas is spent.
      try {
        await call(client, { account: wallet.account, to: tx.to, data: tx.data });
      } catch (err) {
        throw new Error(`${tx.label}: ${tx.to} refused the call from ${wallet.account.address}: ${firstLine(err)}`);
      }
      const hash = await sendTransaction(wallet, { account: wallet.account, chain: wallet.chain ?? null, to: tx.to, data: tx.data });
      opts.log?.(`${tx.label}: ${hash}`);
      const receipt = await waitForTransactionReceipt(client, { hash, timeout: 120_000 });
      if (receipt.status !== 'success') throw new Error(`${tx.label}: transaction ${hash} reverted`);
      return { hash, logs: receipt.logs };
    },
  };
}
