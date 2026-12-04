import type { Client, Transaction, TransactionReceipt } from '@hashgraph/sdk';

export interface TxResult {
  txId: string;
  receipt: TransactionReceipt;
  /** ISO consensus time; only when a record was requested */
  consensusAt?: string;
}

/** Seam between adapters and the network so unit tests never touch Hedera. */
export interface TxRunner {
  run(tx: Transaction, opts?: { record?: boolean }): Promise<TxResult>;
}

/** Executes with the client's operator as payer/signer. getReceipt throws on any non-SUCCESS status. */
export class ClientRunner implements TxRunner {
  constructor(private client: Client) {}
  async run(tx: Transaction, opts: { record?: boolean } = {}): Promise<TxResult> {
    const resp = await tx.execute(this.client);
    const receipt = await resp.getReceipt(this.client);
    const txId = resp.transactionId.toString();
    if (!opts.record) return { txId, receipt };
    const rec = await resp.getRecord(this.client);
    return { txId, receipt, consensusAt: rec.consensusTimestamp.toDate().toISOString() };
  }
}
