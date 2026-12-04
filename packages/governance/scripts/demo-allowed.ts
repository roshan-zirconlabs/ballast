import type { AgentRole } from '@ballast/core';
import { agentName } from '../src/index.js';
import {
  assertConfiguredBroadcaster,
  connectFleetGovernance,
  flagValue,
  isAgentRole,
  links,
  main,
  positionalArgs,
  setupScript,
} from './common.js';

await main(async () => {
  const pos = positionalArgs();
  const rawRole = pos[0] ?? 'planner';
  if (!isAgentRole(rawRole)) {
    throw new Error(`usage: demo-allowed.ts [reader|challenger|planner] [--max-usd 5000]`);
  }
  const role: AgentRole = rawRole;

  const rawMax = flagValue('--max-usd') ?? '5000';
  if (!/^\d+$/.test(rawMax)) {
    throw new Error(`--max-usd must be a non-negative integer, got ${rawMax}`);
  }
  const maxUsdPerPlan = Number(rawMax);

  const { env, ctx } = await setupScript({ requireAccount: true });
  const { gate, gov } = await connectFleetGovernance(env, ctx);
  await assertConfiguredBroadcaster(ctx, env.accountAddress!);

  const ensName = agentName(role, env.parentName);
  console.log(`account: ${env.accountAddress}`);
  console.log(`gate:    ${gate}`);
  console.log(`agent:   ${ctx.agent.account.address} (${ensName})`);

  // 1. Instant allowed action: fleet agent fires an agent in one meta-transaction
  console.log(`\n[1/2] instant fireAgent("${role}") ...`);
  const fired = await gov.fireAgent(role);
  console.log(`  tx:     ${links.tx(fired.hash)}`);
  console.log(`  txId:   ${fired.txId ?? 'unknown'}`);
  console.log(`  status: ${fired.status}`);
  if (fired.failure) {
    throw new Error(`fireAgent inner call failed: ${fired.failure}`);
  }

  // 2. Held action: fleet agent proposes raising ballast.maxUsdPerPlan -> PENDING
  console.log(`\n[2/2] held proposePolicyChange({ role: "${role}", active: true, maxUsdPerPlan: ${maxUsdPerPlan} }) ...`);
  const proposed = await gov.proposePolicyChange({ role, active: true, maxUsdPerPlan }, 'agent');
  console.log(`  tx:          ${links.tx(proposed.hash)}`);
  console.log(`  txId:        ${proposed.txId ?? 'unknown'}`);
  console.log(`  status:      ${proposed.status}`);
  if (proposed.releaseTime !== undefined) {
    console.log(`  releaseTime: ${new Date(Number(proposed.releaseTime) * 1000).toISOString()} (${proposed.releaseTime})`);
  }
  if (proposed.txId !== null) {
    console.log(`\nnext: human owner review -> pnpm --filter @ballast/governance approve ${proposed.txId}`);
  }
});
