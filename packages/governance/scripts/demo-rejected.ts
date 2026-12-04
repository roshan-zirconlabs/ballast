import { toFunctionSelector, type Address } from 'viem';
import { SET_POLICY_SELECTOR } from '../src/index.js';
import {
  connectFleetGovernance,
  links,
  main,
  positionalArgs,
  setupScript,
} from './common.js';

const NON_ALLOWLISTED_TARGET: Address = '0x000000000000000000000000000000000000dEaD';
const SET_TEXT_SELECTOR = toFunctionSelector('setText(bytes,string,string)');

await main(async () => {
  const pos = positionalArgs();
  const pendingArg = pos[0];
  const { env, ctx } = await setupScript({ requireAccount: true });
  const { gate, gov } = await connectFleetGovernance(env, ctx);

  console.log(`account: ${env.accountAddress}`);
  console.log(`gate:    ${gate}`);
  console.log(`agent:   ${ctx.agent.account.address}`);

  // 1. Fleet agent calling a non-allowlisted target
  console.log(`\n[1] rejected: fleet agent calling non-allowlisted target ${NON_ALLOWLISTED_TARGET} ...`);
  const badTarget = await gov.attempt('agent', {
    functionName: 'executeWithTimeLock',
    target: NON_ALLOWLISTED_TARGET,
    selector: SET_POLICY_SELECTOR,
    params: gov.setPolicyParams({ role: 'planner', active: true, maxUsdPerPlan: 1_000_000 }),
  });
  if ('status' in badTarget) {
    throw new Error(`expected non-allowlisted target to revert, but tx ${badTarget.hash} succeeded`);
  }
  console.log(`  tx:    ${links.tx(badTarget.hash)}`);
  console.log(`  error: ${badTarget.errorName} (${badTarget.message})`);

  // 2. Fleet agent calling a non-allowlisted function selector (direct ENSv2 setText)
  console.log(`\n[2] rejected: fleet agent calling non-allowlisted selector ${SET_TEXT_SELECTOR} (setText) ...`);
  const badSelector = await gov.attempt('agent', {
    functionName: 'executeWithTimeLock',
    target: gate,
    selector: SET_TEXT_SELECTOR,
    params: '0x',
  });
  if ('status' in badSelector) {
    throw new Error(`expected non-allowlisted selector to revert, but tx ${badSelector.hash} succeeded`);
  }
  console.log(`  tx:    ${links.tx(badSelector.hash)}`);
  console.log(`  error: ${badSelector.errorName} (${badSelector.message})`);

  // 3. Optional: fleet agent attempting to self-approve a pending tx
  const pending = pendingArg ? [BigInt(pendingArg)] : await gov.pending();
  if (pending.length > 0) {
    const txId = pending[0]!;
    console.log(`\n[3] rejected: fleet agent attempting approveTimeLockExecution(${txId}) ...`);
    const badApprove = await gov.attempt('agent', {
      functionName: 'approveTimeLockExecution',
      txId,
    });
    if ('status' in badApprove) {
      throw new Error(`expected agent self-approve to revert, but tx ${badApprove.hash} succeeded`);
    }
    console.log(`  tx:    ${links.tx(badApprove.hash)}`);
    console.log(`  error: ${badApprove.errorName} (${badApprove.message})`);
  }
});
