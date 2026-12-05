/**
 * Allowlist & RBAC batch encoding + idempotent provisioning for a Bloxchain BasicAccount clone.
 *
 * Uses @bloxchain/sdk encoders (guardConfigBatchExecutionParams, roleConfigBatchExecutionParams)
 * and official addresses from @bloxchain/contracts/official-deployed-addresses.json.
 */
import official from '@bloxchain/contracts/official-deployed-addresses.json' with { type: 'json' };
import {
  ALL_ERROR_ABI,
  BasicFactory,
  EngineBlox,
  GUARD_CONTROLLER_FUNCTION_SELECTORS as GC,
  GUARD_CONTROLLER_OPERATION_TYPES,
  GuardConfigActionType,
  GuardController,
  MetaTransactionSigner,
  RUNTIME_RBAC_FUNCTION_SELECTORS as RBAC,
  RUNTIME_RBAC_OPERATION_TYPES,
  RoleConfigActionType,
  RuntimeRBAC,
  TxAction,
  assertInnerSuccess,
  assertNetworkIsOfficial,
  assertOwnedAccount,
  basicFactorySendGasLimit,
  encodeAddFunctionToRole,
  encodeAddTargetToWhitelist,
  encodeAddWallet,
  encodeCreateRole,
  encodeRegisterFunction,
  encodeRemoveFunctionFromRole,
  getOfficialAddress,
  getOfficialBasicMint,
  guardConfigBatchExecutionParams,
  metaTxDeadlineFor,
  resolveOfficialNetwork,
  roleConfigBatchExecutionParams,
  type GuardConfigAction,
  type OfficialAddressesFile,
  type OfficialBasicMint,
  type RoleConfigAction,
} from '@bloxchain/sdk';
import {
  zeroHash,
  type Address,
  type Chain,
  type Hex,
  type PublicClient,
} from 'viem';
import { SEPOLIA_CHAIN_ID, assertSepoliaChainId } from './config.js';
import { GovernanceError, type Signer } from './governance.js';
import {
  FLEET_AGENT_MAX_WALLETS,
  FLEET_AGENT_ROLE,
  FLEET_AGENT_ROLE_NAME,
  GRANTS,
  REGISTRATIONS,
  REVOKE_SELECTOR,
  SET_POLICY_SELECTOR,
  type Grant,
  type Registration,
} from './roles.js';

export interface SepoliaOfficialCatalog extends OfficialBasicMint {
  guardControllerDefinitions: Address;
  runtimeRBACDefinitions: Address;
  basicFactorySendGasLimit: bigint;
}

/** Resolves Sepolia (11155111) official Bloxchain addresses and factory gas overlay. */
export function resolveSepoliaOfficialCatalog(): SepoliaOfficialCatalog {
  const network = resolveOfficialNetwork(official as OfficialAddressesFile, SEPOLIA_CHAIN_ID);
  assertNetworkIsOfficial(network);
  const mint = getOfficialBasicMint(network);
  return {
    ...mint,
    guardControllerDefinitions: getOfficialAddress(network, 'GuardControllerDefinitions'),
    runtimeRBACDefinitions: getOfficialAddress(network, 'RuntimeRBACDefinitions'),
    basicFactorySendGasLimit: basicFactorySendGasLimit(network),
  };
}

/** Builds GuardConfigAction[] to register missing schemas and whitelist `gate` on them. */
export function buildGuardConfigActions(opts: {
  client: PublicClient;
  definitionsAddress: Address;
  gate: Address;
  registrations?: readonly Registration[];
  missingSchemas?: readonly Hex[];
  missingWhitelists?: readonly Hex[];
}): GuardConfigAction[] {
  const regs = opts.registrations ?? REGISTRATIONS;
  const needSchemas = opts.missingSchemas ? new Set(opts.missingSchemas.map((s) => s.toLowerCase())) : null;
  const needWhitelists = opts.missingWhitelists ? new Set(opts.missingWhitelists.map((s) => s.toLowerCase())) : null;
  const actions: GuardConfigAction[] = [];

  for (const reg of regs) {
    if (!needSchemas || needSchemas.has(reg.selector.toLowerCase())) {
      actions.push({
        actionType: GuardConfigActionType.REGISTER_FUNCTION,
        data: encodeRegisterFunction(
          opts.client,
          opts.definitionsAddress,
          reg.signature,
          reg.operationName,
          reg.supportedActions,
        ),
      });
    }
  }

  for (const reg of regs) {
    if (!needWhitelists || needWhitelists.has(reg.selector.toLowerCase())) {
      actions.push({
        actionType: GuardConfigActionType.ADD_TARGET_TO_WHITELIST,
        data: encodeAddTargetToWhitelist(opts.client, opts.definitionsAddress, reg.selector, opts.gate),
      });
    }
  }

  return actions;
}

/** Encodes GuardConfigAction[] as `executeGuardConfigBatch` executionParams. */
export function encodeGuardConfigBatch(
  client: PublicClient,
  definitionsAddress: Address,
  actions: GuardConfigAction[],
): Hex {
  return guardConfigBatchExecutionParams(client, definitionsAddress, actions);
}

/** Builds RoleConfigAction[] to create the fleet agent role, assign its wallet, and apply grants. */
export function buildRoleConfigActions(opts: {
  client: PublicClient;
  definitionsAddress: Address;
  agentAddress: Address;
  createRole?: boolean;
  addAgentWallet?: boolean;
  grants?: readonly Grant[];
}): RoleConfigAction[] {
  const actions: RoleConfigAction[] = [];

  if (opts.createRole ?? true) {
    actions.push({
      actionType: RoleConfigActionType.CREATE_ROLE,
      data: encodeCreateRole(
        opts.client,
        opts.definitionsAddress,
        FLEET_AGENT_ROLE_NAME,
        FLEET_AGENT_MAX_WALLETS,
      ),
    });
  }

  if (opts.addAgentWallet ?? true) {
    actions.push({
      actionType: RoleConfigActionType.ADD_WALLET,
      data: encodeAddWallet(
        opts.client,
        opts.definitionsAddress,
        FLEET_AGENT_ROLE,
        opts.agentAddress,
      ),
    });
  }

  for (const grant of opts.grants ?? GRANTS) {
    actions.push({
      actionType: RoleConfigActionType.ADD_FUNCTION_TO_ROLE,
      data: encodeAddFunctionToRole(opts.client, opts.definitionsAddress, grant.roleHash, {
        functionSelector: grant.selector,
        grantedActionsBitmap: EngineBlox.createBitmapFromActions(grant.actions),
        handlerForSelectors: grant.handlerForSelectors,
      }),
    });
  }

  return actions;
}

/** Encodes RoleConfigAction[] as `executeRoleConfigBatch` executionParams. */
export function encodeRoleConfigBatch(
  client: PublicClient,
  definitionsAddress: Address,
  actions: RoleConfigAction[],
): Hex {
  return roleConfigBatchExecutionParams(client, definitionsAddress, actions);
}

/** Mints a new BasicAccount clone on Sepolia (or returns existing clone at `index` if already owned by `owner`). */
export async function mintOrLoadAccount(opts: {
  publicClient: PublicClient;
  chain: Chain;
  owner: Signer;
  broadcasterAddress: Address;
  recoveryAddress: Address;
  timeLockPeriodSec: bigint;
  index?: bigint;
  salt?: Hex;
}): Promise<{ account: Address; minted: boolean; hash?: Hex }> {
  assertSepoliaChainId(opts.chain.id);
  const catalog = resolveSepoliaOfficialCatalog();
  const factory = new BasicFactory(
    opts.publicClient,
    opts.owner.wallet,
    catalog.factory,
    opts.chain,
    catalog.basicFactorySendGasLimit,
  );
  const index = opts.index ?? 0n;
  const salt = opts.salt ?? zeroHash;
  const predicted = await factory.predictClone({
    deployer: opts.owner.account.address,
    initialOwner: opts.owner.account.address,
    index,
    salt,
  });

  if (await factory.isClone(predicted)) {
    await assertOwnedAccount(opts.publicClient, predicted, opts.owner.account.address);
    return { account: predicted, minted: false };
  }

  const res = await factory.cloneBloxDeterministic(
    {
      initialOwner: opts.owner.account.address,
      broadcaster: opts.broadcasterAddress,
      recovery: opts.recoveryAddress,
      timeLockPeriodSec: opts.timeLockPeriodSec,
      index,
      salt,
    },
    { from: opts.owner.account.address },
  );
  const receipt = await res.wait();
  if (receipt.status !== 'success') {
    throw new GovernanceError(`BasicFactory.cloneBloxDeterministic reverted (${res.hash})`);
  }
  const mintedAddress = factory.cloneAddressFromReceipt(receipt) ?? predicted;
  return { account: mintedAddress, minted: true, hash: res.hash };
}

/** Discovers the single whitelisted BallastPolicyGate address from the governed account. */
export async function discoverGateAddress(
  publicClient: PublicClient,
  chain: Chain,
  account: Address,
  readAs: Address,
): Promise<Address> {
  const gc = new GuardController(publicClient, undefined, account, chain, readAs);
  const revokeTargets = await gc.getFunctionWhitelistTargets(REVOKE_SELECTOR);
  const policyTargets = await gc.getFunctionWhitelistTargets(SET_POLICY_SELECTOR);
  const revokeUnique = [...new Set(revokeTargets.map((a) => a.toLowerCase()))];
  const policyUnique = [...new Set(policyTargets.map((a) => a.toLowerCase()))];
  if (revokeUnique.length !== 1 || policyUnique.length !== 1 || revokeUnique[0] !== policyUnique[0]) {
    throw new GovernanceError(
      `could not uniquely infer BallastPolicyGate from account ${account} whitelist (revoke=${revokeUnique.length}, setPolicy=${policyUnique.length}); pass BALLAST_GATE_ADDRESS`,
    );
  }
  return revokeTargets[0]!;
}

/** Idempotently configures guard schemas, gate target whitelists, FLEET_AGENT role, and grants. */
/**
 * Explicit gas for config batches. The inner execution forwards gasleft() (gasLimit 0) inside a
 * try/catch, so eth_estimateGas finds the smallest gas at which the OUTER call succeeds, even when
 * the inner batch ran out of gas and was recorded FAILED (seen live on Sepolia: estimate 9.76M,
 * inner FAILED with empty revert data). 30M leaves ample room; unused gas is not charged.
 */
export const CONFIG_BATCH_GAS = 30_000_000n;

export async function ensureAccountConfigured(opts: {
  publicClient: PublicClient;
  chain: Chain;
  account: Address;
  gate: Address;
  owner: Signer;
  broadcaster: Signer;
  agentAddress: Address;
  metaTxTtlSec?: number;
}): Promise<{ guardBatchHash?: Hex; roleBatchHash?: Hex }> {
  assertSepoliaChainId(opts.chain.id);
  const catalog = resolveSepoliaOfficialCatalog();
  const ttl = opts.metaTxTtlSec ?? 3600;
  const gcReader = new GuardController(opts.publicClient, undefined, opts.account, opts.chain, opts.owner.account.address);

  // 1. Check missing function schemas & whitelists
  const missingSchemas: Hex[] = [];
  const missingWhitelists: Hex[] = [];
  for (const reg of REGISTRATIONS) {
    let schemaExists = false;
    try {
      await gcReader.getFunctionSchema(reg.selector);
      schemaExists = true;
    } catch {
      schemaExists = false;
    }
    if (!schemaExists) {
      missingSchemas.push(reg.selector);
      missingWhitelists.push(reg.selector);
      continue;
    }
    const targets = await gcReader.getFunctionWhitelistTargets(reg.selector);
    if (!targets.some((t) => t.toLowerCase() === opts.gate.toLowerCase())) {
      missingWhitelists.push(reg.selector);
    }
  }

  let guardBatchHash: Hex | undefined;
  if (missingSchemas.length > 0 || missingWhitelists.length > 0) {
    const guardActions = buildGuardConfigActions({
      client: opts.publicClient,
      definitionsAddress: catalog.guardControllerDefinitions,
      gate: opts.gate,
      missingSchemas,
      missingWhitelists,
    });
    const executionParams = encodeGuardConfigBatch(
      opts.publicClient,
      catalog.guardControllerDefinitions,
      guardActions,
    );
    guardBatchHash = await submitSignedBatch({
      publicClient: opts.publicClient,
      chain: opts.chain,
      account: opts.account,
      owner: opts.owner,
      broadcaster: opts.broadcaster,
      handlerSelector: GC.GUARD_CONFIG_BATCH_META_SELECTOR as Hex,
      executionSelector: GC.GUARD_CONFIG_BATCH_EXECUTE_SELECTOR as Hex,
      operationType: GUARD_CONTROLLER_OPERATION_TYPES.CONTROLLER_CONFIG_BATCH as Hex,
      executionParams,
      ttl,
      submit: (metaTx) =>
        new GuardController(opts.publicClient, opts.broadcaster.wallet, opts.account, opts.chain)
          .guardConfigBatchRequestAndApprove(metaTx, { from: opts.broadcaster.account.address, gas: CONFIG_BATCH_GAS }),
    });
  }

  // 2. Check missing role, wallet, and function grants
  let roleExists = false;
  let walletAssigned = false;
  try {
    await gcReader.getRole(FLEET_AGENT_ROLE);
    roleExists = true;
    walletAssigned = await gcReader.hasRole(FLEET_AGENT_ROLE, opts.agentAddress);
  } catch {
    roleExists = false;
  }

  const missingGrants: Grant[] = [];
  const replaceGrants: Grant[] = [];
  const permsCache = new Map<Hex, Map<string, number>>();
  for (const grant of GRANTS) {
    if (!roleExists && grant.roleHash.toLowerCase() === FLEET_AGENT_ROLE.toLowerCase()) {
      missingGrants.push(grant);
      continue;
    }
    let rolePerms = permsCache.get(grant.roleHash);
    if (!rolePerms) {
      const list = await gcReader.getActiveRolePermissions(grant.roleHash);
      rolePerms = new Map<string, number>();
      for (const p of list as Array<{ functionSelector: Hex; grantedActionsBitmap: number }>) {
        rolePerms.set(p.functionSelector.toLowerCase(), Number(p.grantedActionsBitmap));
      }
      permsCache.set(grant.roleHash, rolePerms);
    }
    const existingBitmap = rolePerms.get(grant.selector.toLowerCase()) ?? 0;
    const neededBitmap = EngineBlox.createBitmapFromActions(grant.actions);
    if ((existingBitmap & neededBitmap) !== neededBitmap) {
      if (existingBitmap !== 0) replaceGrants.push(grant);
      missingGrants.push(grant);
    }
  }

  let roleBatchHash: Hex | undefined;
  if (!roleExists || !walletAssigned || missingGrants.length > 0) {
    const revokeOldActions: RoleConfigAction[] = replaceGrants.map((grant) => ({
      actionType: RoleConfigActionType.REMOVE_FUNCTION_FROM_ROLE,
      data: encodeRemoveFunctionFromRole(opts.publicClient, catalog.runtimeRBACDefinitions, grant.roleHash, grant.selector),
    }));
    const roleActions = [
      ...revokeOldActions,
      ...buildRoleConfigActions({
        client: opts.publicClient,
        definitionsAddress: catalog.runtimeRBACDefinitions,
        agentAddress: opts.agentAddress,
        createRole: !roleExists,
        addAgentWallet: !walletAssigned,
        grants: missingGrants,
      }),
    ];
    const executionParams = encodeRoleConfigBatch(
      opts.publicClient,
      catalog.runtimeRBACDefinitions,
      roleActions,
    );
    roleBatchHash = await submitSignedBatch({
      publicClient: opts.publicClient,
      chain: opts.chain,
      account: opts.account,
      owner: opts.owner,
      broadcaster: opts.broadcaster,
      handlerSelector: RBAC.ROLE_CONFIG_BATCH_META_SELECTOR as Hex,
      executionSelector: RBAC.ROLE_CONFIG_BATCH_EXECUTE_SELECTOR as Hex,
      operationType: RUNTIME_RBAC_OPERATION_TYPES.ROLE_CONFIG_BATCH as Hex,
      executionParams,
      ttl,
      submit: (metaTx) =>
        new RuntimeRBAC(opts.publicClient, opts.broadcaster.wallet, opts.account, opts.chain)
          .roleConfigBatchRequestAndApprove(metaTx, { from: opts.broadcaster.account.address, gas: CONFIG_BATCH_GAS }),
    });
  }

  return { guardBatchHash, roleBatchHash };
}

async function submitSignedBatch(opts: {
  publicClient: PublicClient;
  chain: Chain;
  account: Address;
  owner: Signer;
  broadcaster: Signer;
  handlerSelector: Hex;
  executionSelector: Hex;
  operationType: Hex;
  executionParams: Hex;
  ttl: number;
  submit: (metaTx: Awaited<ReturnType<MetaTransactionSigner['createSignedMetaTransactionWithSignature']>>) => Promise<{ hash: Hex }>;
}): Promise<Hex> {
  const gc = new GuardController(opts.publicClient, opts.owner.wallet, opts.account, opts.chain);
  const deadline = await metaTxDeadlineFor(opts.publicClient, opts.ttl);
  const metaParams = await gc.createMetaTxParams(
    opts.account,
    opts.handlerSelector,
    TxAction.SIGN_META_REQUEST_AND_APPROVE,
    deadline,
    0n,
    opts.owner.account.address,
  );
  const signer = new MetaTransactionSigner(opts.publicClient, opts.owner.wallet, opts.account, opts.chain);
  const unsigned = await signer.createUnsignedMetaTransactionForNew(
    {
      requester: opts.owner.account.address,
      target: opts.account,
      value: 0n,
      gasLimit: 0n,
      operationType: opts.operationType,
      executionSelector: opts.executionSelector,
      executionParams: opts.executionParams,
    },
    metaParams,
  );
  if (!opts.owner.account.sign) {
    throw new GovernanceError('owner account cannot sign raw digests');
  }
  const signature = await opts.owner.account.sign({ hash: unsigned.message });
  const signed = await signer.createSignedMetaTransactionWithSignature(unsigned, signature);
  const res = await opts.submit(signed);
  const receipt = await opts.publicClient.waitForTransactionReceipt({ hash: res.hash });
  assertInnerSuccess(receipt, { address: opts.account, abi: ALL_ERROR_ABI });
  return res.hash;
}
