import { GuardController, TxAction, flowReadiness, formatFlowReadiness } from '@bloxchain/sdk';
import { getEnsText } from 'viem/actions';
import { normalize } from 'viem/ens';
import {
  BROADCASTER_ROLE,
  FLEET_AGENT_ROLE,
  OWNER_ROLE,
  REVOKE_SELECTOR,
  SET_POLICY_SELECTOR,
  agentName,
} from '../src/index.js';
import {
  AGENT_ROLES,
  connectFleetGovernance,
  links,
  main,
  setupScript,
} from './common.js';

await main(async () => {
  const { env, ctx } = await setupScript({ requireAccount: true });
  const { gate, gov } = await connectFleetGovernance(env, ctx);
  const account = env.accountAddress!;

  const gc = new GuardController(ctx.publicClient, undefined, account, ctx.chain, ctx.owner.account.address);
  const [owner, broadcasters, recovery, timelock, agentWallets, pending] = await Promise.all([
    gc.owner(),
    gc.getBroadcasters(),
    gc.getRecovery(),
    gc.getTimeLockPeriodSec(),
    gc.getAuthorizedWallets(FLEET_AGENT_ROLE).catch(() => []),
    gov.pending(),
  ]);

  console.log(`network:     Sepolia (${ctx.chainId})`);
  console.log(`account:     ${links.address(account)}`);
  console.log(`gate:        ${links.address(gate)}`);
  console.log(`owner:       ${owner}`);
  console.log(`broadcaster: ${broadcasters.join(', ')}`);
  console.log(`recovery:    ${recovery}`);
  console.log(`timelock:    ${timelock}s`);
  console.log(`fleet agent: ${agentWallets.length ? agentWallets.join(', ') : '(none)'}`);

  const revokeReady = await flowReadiness(gc, {
    selector: REVOKE_SELECTOR,
    targets: [gate],
    roles: [
      { role: FLEET_AGENT_ROLE, actions: [TxAction.SIGN_META_REQUEST_AND_APPROVE] },
      { role: BROADCASTER_ROLE, actions: [TxAction.EXECUTE_META_REQUEST_AND_APPROVE] },
    ],
  });
  const policyReady = await flowReadiness(gc, {
    selector: SET_POLICY_SELECTOR,
    targets: [gate],
    roles: [
      { role: FLEET_AGENT_ROLE, actions: [TxAction.EXECUTE_TIME_DELAY_REQUEST] },
      { role: OWNER_ROLE, actions: [TxAction.SIGN_META_APPROVE, TxAction.EXECUTE_TIME_DELAY_APPROVE] },
      { role: BROADCASTER_ROLE, actions: [TxAction.EXECUTE_META_APPROVE] },
    ],
  });

  console.log(`\nflow revokeAgent: ${revokeReady.open ? 'OPEN' : 'BLOCKED'}`);
  if (!revokeReady.open) console.log(formatFlowReadiness(revokeReady));
  console.log(`flow setPolicy:   ${policyReady.open ? 'OPEN' : 'BLOCKED'}`);
  if (!policyReady.open) console.log(formatFlowReadiness(policyReady));

  console.log(`\npending transactions (${pending.length}):`);
  for (const txId of pending) {
    const info = await gov.describe(txId);
    const releaseIso = new Date(Number(info.releaseTime) * 1000).toISOString();
    console.log(`  #${txId} [${info.status}] release=${releaseIso} requester=${info.requester}`);
    if (info.change) {
      console.log(
        `       setPolicy active=${info.change.active} maxUsdPerPlan=${info.change.maxUsdPerPlan} updatedAt=${info.change.updatedAt}`,
      );
    }
  }

  console.log(`\nENS agent policies (${env.parentName}):`);
  for (const role of AGENT_ROLES) {
    const name = normalize(agentName(role, env.parentName));
    const [status, maxUsd, updatedAt] = await Promise.all([
      getEnsText(ctx.publicClient, { name, key: 'ballast.status' }).catch(() => null),
      getEnsText(ctx.publicClient, { name, key: 'ballast.maxUsdPerPlan' }).catch(() => null),
      getEnsText(ctx.publicClient, { name, key: 'ballast.updatedAt' }).catch(() => null),
    ]);
    console.log(
      `  ${name}: status=${status ?? '(none)'} maxUsdPerPlan=${maxUsd ?? '(none)'} updatedAt=${updatedAt ?? '(none)'}`,
    );
  }
});
