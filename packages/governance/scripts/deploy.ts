import {
  BROADCASTER_ROLE,
  FLEET_AGENT_ROLE,
  OWNER_ROLE,
  REVOKE_SELECTOR,
  SET_POLICY_SELECTOR,
  ballastPolicyGateAbi,
  ballastPolicyGateBytecode,
  dnsEncode,
  ensureAccountConfigured,
  mintOrLoadAccount,
  mockTextResolverAbi,
  mockTextResolverBytecode,
  resolveSepoliaOfficialCatalog,
} from '../src/index.js';
import {
  GuardController,
  TxAction,
  assertOwnedAccount,
  flowReadiness,
  formatFlowReadiness,
} from '@bloxchain/sdk';
import {
  encodeFunctionData,
  isAddressEqual,
  keccak256,
  parseAbi,
  toHex,
  type Address,
  type Hex,
} from 'viem';
import { flagValue, hasFlag, links, main, setupScript } from './common.js';

const PERMISSIONED_RESOLVER_ABI = parseAbi([
  'function setText(bytes name, string key, string value) external',
  'function grantSetterRoles(bytes setter, address account) external returns (bool)',
  'function hasRootRoles(uint256 roleBitmap, address account) external view returns (bool)',
]);

const ROLE_SET_TEXT = 1n << 4n;
const POLICY_KEYS = ['ballast.status', 'ballast.maxUsdPerPlan', 'ballast.updatedAt'] as const;

await main(async () => {
  const { env, ctx } = await setupScript({ requireAccount: false });
  const catalog = resolveSepoliaOfficialCatalog();
  const useMockResolver = hasFlag('--mock-resolver');
  const indexRaw = flagValue('--index') ?? '0';
  if (!/^\d+$/.test(indexRaw)) {
    throw new Error(`--index must be a non-negative integer, got ${indexRaw}`);
  }
  const index = BigInt(indexRaw);

  console.log(`network: Sepolia (${ctx.chainId})`);
  console.log(`official BasicFactory: ${catalog.factory}`);
  console.log(`owner:       ${ctx.owner.account.address}`);
  console.log(`agent:       ${ctx.agent.account.address}`);
  console.log(`broadcaster: ${ctx.broadcaster.account.address}`);
  console.log(`parent:      ${env.parentName}`);

  // 1. Mint or adopt governed BasicAccount
  let accountAddress: Address;
  if (env.accountAddress) {
    accountAddress = await assertOwnedAccount(ctx.publicClient, env.accountAddress, ctx.owner.account.address);
    console.log(`account:     ${accountAddress} (existing, owner verified)`);
  } else {
    const recovery = env.recoveryAddress ?? ctx.owner.account.address;
    const res = await mintOrLoadAccount({
      publicClient: ctx.publicClient,
      chain: ctx.chain,
      owner: ctx.owner,
      broadcasterAddress: ctx.broadcaster.account.address,
      recoveryAddress: recovery,
      timeLockPeriodSec: env.timeLockPeriodSec,
      index,
    });
    accountAddress = res.account;
    console.log(
      res.minted
        ? `account:     ${accountAddress} (minted, tx ${links.tx(res.hash!)})`
        : `account:     ${accountAddress} (already minted at index ${index})`,
    );
  }

  // 2. Resolve or deploy resolver
  let resolverAddress = env.resolverAddress;
  if (!resolverAddress && useMockResolver) {
    const hash = await ctx.owner.wallet.deployContract({
      account: ctx.owner.account,
      chain: ctx.chain,
      abi: mockTextResolverAbi,
      bytecode: mockTextResolverBytecode,
    });
    const receipt = await ctx.publicClient.waitForTransactionReceipt({ hash });
    if (!receipt.contractAddress) throw new Error('MockTextResolver deployment returned no contractAddress');
    resolverAddress = receipt.contractAddress;
    console.log(`resolver:    ${resolverAddress} (MockTextResolver deployed, tx ${links.tx(hash)})`);
  } else if (!resolverAddress) {
    const found = await ctx.publicClient.getEnsResolver({ name: env.parentName });
    if (!found) {
      throw new Error(
        `no Sepolia ENS resolver found for ${env.parentName}; set one on sepolia.app.ens.domains, set BALLAST_RESOLVER_ADDRESS, or pass --mock-resolver`,
      );
    }
    resolverAddress = found;
    console.log(`resolver:    ${resolverAddress} (ENS universal resolver lookup)`);
  } else {
    console.log(`resolver:    ${resolverAddress} (BALLAST_RESOLVER_ADDRESS)`);
  }

  // 3. Deploy or adopt BallastPolicyGate
  let gateAddress = env.gateAddress;
  if (gateAddress) {
    const gateAccount = await ctx.publicClient.readContract({
      address: gateAddress,
      abi: ballastPolicyGateAbi,
      functionName: 'account',
    });
    if (!isAddressEqual(gateAccount, accountAddress)) {
      throw new Error(`BALLAST_GATE_ADDRESS ${gateAddress} targets account ${gateAccount}, expected ${accountAddress}`);
    }
    console.log(`gate:        ${gateAddress} (existing)`);
  } else {
    const hash = await ctx.owner.wallet.deployContract({
      account: ctx.owner.account,
      chain: ctx.chain,
      abi: ballastPolicyGateAbi,
      bytecode: ballastPolicyGateBytecode,
      args: [accountAddress, resolverAddress, dnsEncode(env.parentName)],
    });
    const receipt = await ctx.publicClient.waitForTransactionReceipt({ hash });
    if (!receipt.contractAddress) throw new Error('BallastPolicyGate deployment returned no contractAddress');
    gateAddress = receipt.contractAddress;
    console.log(`gate:        ${gateAddress} (deployed, tx ${links.tx(hash)})`);
  }

  // 4. Grant resolver per-key permissions to BallastPolicyGate
  await grantResolverKeys(ctx, resolverAddress, gateAddress);

  // 5. Configure GuardController + RuntimeRBAC on the governed Account
  const { guardBatchHash, roleBatchHash } = await ensureAccountConfigured({
    publicClient: ctx.publicClient,
    chain: ctx.chain,
    account: accountAddress,
    gate: gateAddress,
    owner: ctx.owner,
    broadcaster: ctx.broadcaster,
    agentAddress: ctx.agent.account.address,
  });
  console.log(
    guardBatchHash
      ? `guard batch: ${links.tx(guardBatchHash)}`
      : 'guard batch: already configured (skipped)',
  );
  console.log(
    roleBatchHash
      ? `role batch:  ${links.tx(roleBatchHash)}`
      : 'role batch:  already configured (skipped)',
  );

  // 6. Verify flow readiness on both selectors
  const reader = new GuardController(ctx.publicClient, undefined, accountAddress, ctx.chain, ctx.owner.account.address);
  const revokeReady = await flowReadiness(reader, {
    selector: REVOKE_SELECTOR,
    targets: [gateAddress],
    roles: [
      { role: FLEET_AGENT_ROLE, actions: [TxAction.SIGN_META_REQUEST_AND_APPROVE] },
      { role: BROADCASTER_ROLE, actions: [TxAction.EXECUTE_META_REQUEST_AND_APPROVE] },
    ],
  });
  const policyReady = await flowReadiness(reader, {
    selector: SET_POLICY_SELECTOR,
    targets: [gateAddress],
    roles: [
      { role: FLEET_AGENT_ROLE, actions: [TxAction.EXECUTE_TIME_DELAY_REQUEST] },
      { role: OWNER_ROLE, actions: [TxAction.SIGN_META_APPROVE, TxAction.EXECUTE_TIME_DELAY_APPROVE] },
      { role: BROADCASTER_ROLE, actions: [TxAction.EXECUTE_META_APPROVE] },
    ],
  });
  if (!revokeReady.open) throw new Error(`revokeAgent flow not ready:\n${formatFlowReadiness(revokeReady)}`);
  if (!policyReady.open) throw new Error(`setPolicy flow not ready:\n${formatFlowReadiness(policyReady)}`);

  console.log('\nready. export or add to .env:');
  console.log(`BLOX_ACCOUNT_ADDRESS=${accountAddress}`);
  console.log(`BALLAST_GATE_ADDRESS=${gateAddress}`);
});

async function grantResolverKeys(
  ctx: Awaited<ReturnType<typeof setupScript>>['ctx'],
  resolver: Address,
  gate: Address,
): Promise<void> {
  // Probe MockTextResolver.canSetKey first
  let isMock = false;
  try {
    await ctx.publicClient.readContract({
      address: resolver,
      abi: mockTextResolverAbi,
      functionName: 'admin',
    });
    isMock = true;
  } catch {
    isMock = false;
  }

  if (isMock) {
    for (const key of POLICY_KEYS) {
      const allowed = await ctx.publicClient.readContract({
        address: resolver,
        abi: mockTextResolverAbi,
        functionName: 'canSetKey',
        args: [keccakString(key), gate],
      });
      if (!allowed) {
        const hash = await ctx.owner.wallet.writeContract({
          account: ctx.owner.account,
          chain: ctx.chain,
          address: resolver,
          abi: mockTextResolverAbi,
          functionName: 'grantTextKey',
          args: [key, gate],
        });
        await ctx.publicClient.waitForTransactionReceipt({ hash });
        console.log(`resolver key ${key} granted to gate (mock, tx ${links.tx(hash)})`);
      }
    }
    return;
  }

  const mayGrant = await ctx.publicClient.readContract({
    address: resolver,
    abi: PERMISSIONED_RESOLVER_ABI,
    functionName: 'hasRootRoles',
    args: [ROLE_SET_TEXT, ctx.owner.account.address],
  });
  if (!mayGrant) {
    throw new Error(
      `owner ${ctx.owner.account.address} lacks root ROLE_SET_TEXT on PermissionedResolver ${resolver}`,
    );
  }
  for (const key of POLICY_KEYS) {
    const setter = encodeFunctionData({
      abi: PERMISSIONED_RESOLVER_ABI,
      functionName: 'setText',
      args: ['0x', key, ''],
    });
    const hash = await ctx.owner.wallet.writeContract({
      account: ctx.owner.account,
      chain: ctx.chain,
      address: resolver,
      abi: PERMISSIONED_RESOLVER_ABI,
      functionName: 'grantSetterRoles',
      args: [setter, gate],
    });
    await ctx.publicClient.waitForTransactionReceipt({ hash });
    console.log(`resolver key ${key} granted to gate (tx ${links.tx(hash)})`);
  }
}

function keccakString(s: string): Hex {
  return keccak256(toHex(s));
}
