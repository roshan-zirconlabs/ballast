import {
  assertConfiguredBroadcaster,
  connectFleetGovernance,
  hasFlag,
  links,
  main,
  positionalArgs,
  setupScript,
} from './common.js';

await main(async () => {
  const { env, ctx } = await setupScript({ requireAccount: true });
  const { gov } = await connectFleetGovernance(env, ctx);

  const cancel = hasFlag('--cancel');
  const directExecute = hasFlag('--execute');
  if (cancel && directExecute) {
    throw new Error('pass at most one of --cancel or --execute');
  }

  const pos = positionalArgs();
  let txId: bigint;
  if (pos[0]) {
    if (!/^\d+$/.test(pos[0])) throw new Error(`invalid txId: ${pos[0]}`);
    txId = BigInt(pos[0]);
  } else {
    const pending = await gov.pending();
    if (pending.length === 0) {
      throw new Error('no pending transactions on account');
    }
    if (pending.length > 1) {
      throw new Error(`multiple pending transactions (${pending.join(', ')}); pass <txId> explicitly`);
    }
    txId = pending[0]!;
  }

  const info = await gov.describe(txId);
  console.log(`txId ${txId}: status=${info.status}, requester=${info.requester}, target=${info.target}`);
  if (info.change) {
    console.log(
      `  policy: active=${info.change.active}, maxUsdPerPlan=${info.change.maxUsdPerPlan}, updatedAt=${info.change.updatedAt}`,
    );
  }

  if (!cancel && !directExecute) {
    await assertConfiguredBroadcaster(ctx, env.accountAddress!);
  }

  const out = cancel
    ? await gov.cancel(txId)
    : directExecute
      ? await gov.execute(txId)
      : await gov.approve(txId);

  console.log(`tx:     ${links.tx(out.hash)}`);
  console.log(`status: ${out.status}`);
  if (out.failure) {
    throw new Error(`inner execution failed: ${out.failure}`);
  }
});
