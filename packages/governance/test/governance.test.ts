import { describe, expect, it } from 'vitest';
import {
  EngineBlox,
  GUARD_CONTROLLER_FUNCTION_SELECTORS as GC,
  GuardConfigActionType,
  RoleConfigActionType,
  TxAction,
} from '@bloxchain/sdk';
import {
  createPublicClient,
  custom,
  decodeAbiParameters,
  parseAbiParameters,
  toFunctionSelector,
  type Address,
  type Hex,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { mainnet, sepolia } from 'viem/chains';
import {
  BROADCASTER_ROLE,
  FLEET_AGENT_MAX_WALLETS,
  FLEET_AGENT_ROLE,
  FLEET_AGENT_ROLE_NAME,
  FleetGovernance,
  GRANTS,
  GovernanceError,
  OWNER_ROLE,
  REGISTRATIONS,
  REVOKE_SELECTOR,
  SEPOLIA_CHAIN_ID,
  SET_POLICY_SELECTOR,
  assertSepoliaChainId,
  buildGuardConfigActions,
  buildRoleConfigActions,
  createSepoliaContext,
  discoverGateAddress,
  dnsDecode,
  dnsEncode,
  encodeGuardConfigBatch,
  encodeRoleConfigBatch,
  ensureAccountConfigured,
  readGovernanceEnv,
  readGovernanceSnapshot,
  resolveSepoliaOfficialCatalog,
} from '../src/index.js';
import { FakeBloxchain, makeMockPublicClient, makeMockSigner } from './fakeBloxchain.js';

// Deterministic Hardhat/Anvil test keys — never hold real funds
const OWNER_KEY = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80' as Hex;
const AGENT_KEY = '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d' as Hex;
const BROADCASTER_KEY = '0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a' as Hex;

const ACCOUNT_ADDR = '0x1000000000000000000000000000000000000001' as Address;
const GATE_ADDR = '0x2000000000000000000000000000000000000002' as Address;
const DEAD_TARGET = '0x000000000000000000000000000000000000dEaD' as Address;
const PARENT_NAME = 'ballast.eth';

function setupConfiguredChain() {
  const ownerAddr = privateKeyToAccount(OWNER_KEY).address;
  const broadcasterAddr = privateKeyToAccount(BROADCASTER_KEY).address;
  const fake = new FakeBloxchain({
    accountAddress: ACCOUNT_ADDR,
    gateAddress: GATE_ADDR,
    ownerAddress: ownerAddr,
    broadcasterAddress: broadcasterAddr,
    parentDns: dnsEncode(PARENT_NAME),
  });
  const transport = fake.transport();
  const publicClient = makeMockPublicClient(transport);
  const owner = makeMockSigner(OWNER_KEY, transport);
  const agent = makeMockSigner(AGENT_KEY, transport);
  const broadcaster = makeMockSigner(BROADCASTER_KEY, transport);
  const gov = new FleetGovernance({
    publicClient,
    chain: sepolia,
    account: ACCOUNT_ADDR,
    gate: GATE_ADDR,
    parentName: PARENT_NAME,
    owner,
    agent,
    broadcaster,
    now: () => new Date('2026-12-04T12:00:00.000Z'),
  });
  return { fake, publicClient, owner, agent, broadcaster, gov };
}

describe('allowlist & RBAC encoding', () => {
  it('encodes DNS names and distinct gate selectors', () => {
    expect(dnsEncode('planner.ballast.eth')).toBe('0x07706c616e6e65720762616c6c6173740365746800');
    expect(REVOKE_SELECTOR).not.toBe(SET_POLICY_SELECTOR);
    const setPolicyReg = REGISTRATIONS.find((r) => r.selector === SET_POLICY_SELECTOR)!;
    expect(setPolicyReg.supportedActions).not.toContain(TxAction.SIGN_META_REQUEST_AND_APPROVE);
  });

  it('encodes GuardConfigBatch with REGISTER_FUNCTION and ADD_TARGET_TO_WHITELIST', () => {
    const { publicClient } = setupConfiguredChain();
    const catalog = resolveSepoliaOfficialCatalog();
    expect(catalog.factory.toLowerCase()).toBe('0xd0b7fb73518a6f02a06213c909ecb9f410c48da8');
    expect(catalog.basicFactorySendGasLimit).toBe(100_000_000n);

    const actions = buildGuardConfigActions({
      client: publicClient,
      definitionsAddress: catalog.guardControllerDefinitions,
      gate: GATE_ADDR,
    });
    expect(actions).toHaveLength(4);

    const encoded = encodeGuardConfigBatch(publicClient, catalog.guardControllerDefinitions, actions);
    const [decoded] = decodeAbiParameters(parseAbiParameters('(uint8 actionType, bytes data)[]'), encoded);
    expect(decoded).toHaveLength(4);
    expect(decoded[0]!.actionType).toBe(GuardConfigActionType.REGISTER_FUNCTION);
    expect(decoded[1]!.actionType).toBe(GuardConfigActionType.REGISTER_FUNCTION);
    expect(decoded[2]!.actionType).toBe(GuardConfigActionType.ADD_TARGET_TO_WHITELIST);
    expect(decoded[3]!.actionType).toBe(GuardConfigActionType.ADD_TARGET_TO_WHITELIST);

    const [sel0, tgt0] = decodeAbiParameters(parseAbiParameters('bytes4, address'), decoded[2]!.data);
    const [sel1, tgt1] = decodeAbiParameters(parseAbiParameters('bytes4, address'), decoded[3]!.data);
    expect(sel0.toLowerCase()).toBe(REVOKE_SELECTOR.toLowerCase());
    expect(sel1.toLowerCase()).toBe(SET_POLICY_SELECTOR.toLowerCase());
    expect(tgt0.toLowerCase()).toBe(GATE_ADDR.toLowerCase());
    expect(tgt1.toLowerCase()).toBe(GATE_ADDR.toLowerCase());
  });

  it('encodes RoleConfigBatch with CREATE_ROLE, ADD_WALLET, and self-referenced runtime grants', () => {
    const { publicClient, agent } = setupConfiguredChain();
    const catalog = resolveSepoliaOfficialCatalog();

    const actions = buildRoleConfigActions({
      client: publicClient,
      definitionsAddress: catalog.runtimeRBACDefinitions,
      agentAddress: agent.account.address,
    });
    expect(actions).toHaveLength(2 + GRANTS.length);

    const encoded = encodeRoleConfigBatch(publicClient, catalog.runtimeRBACDefinitions, actions);
    const [decoded] = decodeAbiParameters(parseAbiParameters('(uint8 actionType, bytes data)[]'), encoded);

    expect(decoded[0]!.actionType).toBe(RoleConfigActionType.CREATE_ROLE);
    const [roleName, maxWallets] = decodeAbiParameters(parseAbiParameters('string, uint256'), decoded[0]!.data);
    expect(roleName).toBe(FLEET_AGENT_ROLE_NAME);
    expect(maxWallets).toBe(FLEET_AGENT_MAX_WALLETS);

    expect(decoded[1]!.actionType).toBe(RoleConfigActionType.ADD_WALLET);
    const [roleHash, wallet] = decodeAbiParameters(parseAbiParameters('bytes32, address'), decoded[1]!.data);
    expect(roleHash).toBe(FLEET_AGENT_ROLE);
    expect(wallet.toLowerCase()).toBe(agent.account.address.toLowerCase());

    // Check every ADD_FUNCTION_TO_ROLE entry: runtime selectors self-reference, no mixed meta-sign+meta-execute
    const metaSignMask = (1 << 3) | (1 << 4) | (1 << 5);
    const metaExecMask = (1 << 6) | (1 << 7) | (1 << 8);
    for (let i = 2; i < decoded.length; i++) {
      expect(decoded[i]!.actionType).toBe(RoleConfigActionType.ADD_FUNCTION_TO_ROLE);
      const [, perm] = decodeAbiParameters(parseAbiParameters('bytes32, (bytes4, uint16, bytes4[])'), decoded[i]!.data);
      const [selector, bitmap, handlers] = perm;
      expect((bitmap & metaSignMask) !== 0 && (bitmap & metaExecMask) !== 0).toBe(false);
      if (selector.toLowerCase() === REVOKE_SELECTOR.toLowerCase() || selector.toLowerCase() === SET_POLICY_SELECTOR.toLowerCase()) {
        expect(handlers.map((h) => h.toLowerCase())).toEqual([selector.toLowerCase()]);
      }
      if (selector.toLowerCase() === (GC.REQUEST_AND_APPROVE_EXECUTION_SELECTOR as Hex).toLowerCase()) {
        expect(handlers.map((h) => h.toLowerCase())).toEqual([selector.toLowerCase()]);
      }
    }
  });

  it('provisions account idempotently via ensureAccountConfigured', async () => {
    const { publicClient, owner, broadcaster, agent, fake } = setupConfiguredChain();
    const first = await ensureAccountConfigured({
      publicClient,
      chain: sepolia,
      account: ACCOUNT_ADDR,
      gate: GATE_ADDR,
      owner,
      broadcaster,
      agentAddress: agent.account.address,
    });
    expect(first.guardBatchHash).toBeDefined();
    expect(first.roleBatchHash).toBeDefined();
    expect(fake.whitelists.get(REVOKE_SELECTOR.toLowerCase())?.has(GATE_ADDR.toLowerCase())).toBe(true);
    expect(fake.roles.get(FLEET_AGENT_ROLE.toLowerCase())?.wallets.has(agent.account.address.toLowerCase())).toBe(true);
    expect(fake.roles.get(OWNER_ROLE.toLowerCase())?.permissions.has(SET_POLICY_SELECTOR.toLowerCase())).toBe(true);
    expect(fake.roles.get(BROADCASTER_ROLE.toLowerCase())?.permissions.has(REVOKE_SELECTOR.toLowerCase())).toBe(true);

    // Second call should find everything present and skip both batches
    const second = await ensureAccountConfigured({
      publicClient,
      chain: sepolia,
      account: ACCOUNT_ADDR,
      gate: GATE_ADDR,
      owner,
      broadcaster,
      agentAddress: agent.account.address,
    });
    expect(second.guardBatchHash).toBeUndefined();
    expect(second.roleBatchHash).toBeUndefined();
  });
});

describe('FleetGovernance flows (mocked viem transport)', () => {
  it('allows instant fireAgent by fleet agent in one meta-tx', async () => {
    const { fake, publicClient, owner, broadcaster, agent, gov } = setupConfiguredChain();
    await ensureAccountConfigured({
      publicClient,
      chain: sepolia,
      account: ACCOUNT_ADDR,
      gate: GATE_ADDR,
      owner,
      broadcaster,
      agentAddress: agent.account.address,
    });

    const out = await gov.fireAgent('planner');
    expect(out.status).toBe('COMPLETED');
    expect(out.txId).toBe(3n);
    expect(out.failure).toBeUndefined();
    expect(fake.getEnsText('planner.ballast.eth', 'ballast.status')).toBe('revoked');
    expect(fake.getEnsText('planner.ballast.eth', 'ballast.updatedAt')).toBe('2026-12-04T12:00:00.000Z');
  });

  it('holds raise (proposePolicyChange) until owner approves or timelock passes', async () => {
    const { fake, publicClient, owner, broadcaster, agent, gov } = setupConfiguredChain();
    await ensureAccountConfigured({
      publicClient,
      chain: sepolia,
      account: ACCOUNT_ADDR,
      gate: GATE_ADDR,
      owner,
      broadcaster,
      agentAddress: agent.account.address,
    });

    // 1. Agent proposes raising limit -> PENDING
    const proposed = await gov.proposePolicyChange({ role: 'planner', active: true, maxUsdPerPlan: 5000 });
    expect(proposed.status).toBe('PENDING');
    expect(proposed.txId).toBe(3n);
    expect(proposed.releaseTime).toBeDefined();
    expect(await gov.pending()).toEqual([3n]);

    const desc = await gov.describe(3n);
    expect(desc.change?.active).toBe(true);
    expect(desc.change?.maxUsdPerPlan).toBe(5000n);
    expect(fake.getEnsText('planner.ballast.eth', 'ballast.maxUsdPerPlan')).toBeUndefined();

    // 2. Direct execute before releaseTime reverts BeforeReleaseTime
    await expect(gov.execute(3n)).rejects.toThrow(/BeforeReleaseTime/);

    // 3. Human owner approves via meta-tx immediately -> COMPLETED
    const approved = await gov.approve(3n);
    expect(approved.status).toBe('COMPLETED');
    expect(await gov.pending()).toEqual([]);
    expect(fake.getEnsText('planner.ballast.eth', 'ballast.status')).toBe('active');
    expect(fake.getEnsText('planner.ballast.eth', 'ballast.maxUsdPerPlan')).toBe('5000');

    // 4. Direct execute succeeds once chain time passes releaseTime
    const p2 = await gov.proposePolicyChange({ role: 'reader', active: true, maxUsdPerPlan: 2500 });
    expect(p2.txId).toBe(4n);
    fake.timestamp = p2.releaseTime! + 1n;
    const executed = await gov.execute(4n);
    expect(executed.status).toBe('COMPLETED');
    expect(fake.getEnsText('reader.ballast.eth', 'ballast.maxUsdPerPlan')).toBe('2500');

    // 5. Owner can cancel a held request
    const p3 = await gov.proposePolicyChange({ role: 'challenger', active: true, maxUsdPerPlan: 9999 });
    const cancelled = await gov.cancel(p3.txId!);
    expect(cancelled.status).toBe('CANCELLED');
    expect(fake.getEnsText('challenger.ballast.eth', 'ballast.maxUsdPerPlan')).toBeUndefined();
  });

  it('rejects non-allowlisted target, non-allowlisted selector, and agent self-approve on-chain', async () => {
    const { publicClient, owner, broadcaster, agent, gov } = setupConfiguredChain();
    await ensureAccountConfigured({
      publicClient,
      chain: sepolia,
      account: ACCOUNT_ADDR,
      gate: GATE_ADDR,
      owner,
      broadcaster,
      agentAddress: agent.account.address,
    });

    // Non-allowlisted target -> TargetNotWhitelisted
    const badTarget = await gov.attempt('agent', {
      functionName: 'executeWithTimeLock',
      target: DEAD_TARGET,
      selector: SET_POLICY_SELECTOR,
      params: gov.setPolicyParams({ role: 'planner', active: true, maxUsdPerPlan: 1_000_000 }),
    });
    expect('errorName' in badTarget).toBe(true);
    if ('errorName' in badTarget) {
      expect(badTarget.receipt.status).toBe('reverted');
      expect(badTarget.errorName).toBe('TargetNotWhitelisted');
    }

    // Non-allowlisted function selector -> ResourceNotFound
    const setTextSelector = toFunctionSelector('setText(bytes,string,string)');
    const badSelector = await gov.attempt('agent', {
      functionName: 'executeWithTimeLock',
      target: GATE_ADDR,
      selector: setTextSelector,
      params: '0x',
    });
    expect('errorName' in badSelector).toBe(true);
    if ('errorName' in badSelector) {
      expect(badSelector.receipt.status).toBe('reverted');
      expect(badSelector.errorName).toBe('ResourceNotFound');
    }

    // Fleet agent attempting to approve its own held proposal -> NoPermission
    const held = await gov.proposePolicyChange({ role: 'planner', active: true, maxUsdPerPlan: 7500 });
    const badApprove = await gov.attempt('agent', {
      functionName: 'approveTimeLockExecution',
      txId: held.txId!,
    });
    expect('errorName' in badApprove).toBe(true);
    if ('errorName' in badApprove) {
      expect(badApprove.receipt.status).toBe('reverted');
      expect(badApprove.errorName).toBe('NoPermission');
    }
  });

  it('supports 2-key topology (owner also holds BROADCASTER_ROLE) and discovers gate from whitelist', async () => {
    const ownerAddr = privateKeyToAccount(OWNER_KEY).address;
    const fake = new FakeBloxchain({
      accountAddress: ACCOUNT_ADDR,
      gateAddress: GATE_ADDR,
      ownerAddress: ownerAddr,
      broadcasterAddress: ownerAddr,
      parentDns: dnsEncode(PARENT_NAME),
    });
    const transport = fake.transport();
    const publicClient = makeMockPublicClient(transport);
    const owner = makeMockSigner(OWNER_KEY, transport);
    const agent = makeMockSigner(AGENT_KEY, transport);

    await ensureAccountConfigured({
      publicClient,
      chain: sepolia,
      account: ACCOUNT_ADDR,
      gate: GATE_ADDR,
      owner,
      broadcaster: owner,
      agentAddress: agent.account.address,
    });

    const discovered = await discoverGateAddress(publicClient, sepolia, ACCOUNT_ADDR, owner.account.address);
    expect(discovered.toLowerCase()).toBe(GATE_ADDR.toLowerCase());

    const gov = new FleetGovernance({
      publicClient,
      chain: sepolia,
      account: ACCOUNT_ADDR,
      gate: discovered,
      parentName: PARENT_NAME,
      owner,
      agent,
      broadcaster: owner,
    });
    const fired = await gov.fireAgent('reader');
    expect(fired.status).toBe('COMPLETED');
    expect(fake.getEnsText('reader.ballast.eth', 'ballast.status')).toBe('revoked');

    const held = await gov.proposePolicyChange({ role: 'reader', active: true, maxUsdPerPlan: 1200 });
    expect(held.status).toBe('PENDING');
    const approved = await gov.approve(held.txId!);
    expect(approved.status).toBe('COMPLETED');
    expect(fake.getEnsText('reader.ballast.eth', 'ballast.maxUsdPerPlan')).toBe('1200');
  });
});

describe('chainId guard & env validation', () => {
  it('refuses Ethereum mainnet in FleetGovernance constructor', () => {
    const { publicClient } = setupConfiguredChain();
    expect(
      () =>
        new FleetGovernance({
          publicClient,
          chain: mainnet,
          account: ACCOUNT_ADDR,
          gate: GATE_ADDR,
          parentName: PARENT_NAME,
        }),
    ).toThrow(GovernanceError);
  });

  it('assertSepoliaChainId refuses any chainId other than 11155111', () => {
    expect(() => assertSepoliaChainId(1)).toThrow(/11155111/);
    expect(() => assertSepoliaChainId(8453)).toThrow(/11155111/);
    expect(() => assertSepoliaChainId(31337)).toThrow(/11155111/);
    expect(() => assertSepoliaChainId(SEPOLIA_CHAIN_ID)).not.toThrow();
  });

  it('createSepoliaContext refuses an RPC reporting non-Sepolia eth_chainId', async () => {
    const env = readGovernanceEnv(
      { requireAccount: true },
      {
        SEPOLIA_RPC_URL: 'https://rpc.example.invalid',
        BLOX_OWNER_PRIVATE_KEY: OWNER_KEY,
        BLOX_AGENT_PRIVATE_KEY: AGENT_KEY,
        BLOX_ACCOUNT_ADDRESS: ACCOUNT_ADDR,
        ENS_PARENT_NAME: PARENT_NAME,
      },
    );

    const wrongChainTransport = (hexChainId: Hex) =>
      custom({
        request: async ({ method }) => {
          if (method === 'eth_chainId') return hexChainId;
          throw new Error(`unexpected method ${method}`);
        },
      });

    await expect(createSepoliaContext(env, { transport: wrongChainTransport('0x1') })).rejects.toThrow(/11155111/);
    await expect(createSepoliaContext(env, { transport: wrongChainTransport('0x7a69') })).rejects.toThrow(/11155111/);

    const okCtx = await createSepoliaContext(env, { transport: wrongChainTransport('0xaa36a7') });
    expect(okCtx.chainId).toBe(11155111);
    // Broadcaster defaults to owner in 2-key setup
    expect(okCtx.broadcaster.account.address).toBe(okCtx.owner.account.address);
    void createPublicClient;
  });

  it('readGovernanceEnv prints only missing variable NAMES and never values', () => {
    expect(() => readGovernanceEnv({ requireAccount: true }, {})).toThrow(
      'missing env: SEPOLIA_RPC_URL, BLOX_OWNER_PRIVATE_KEY, BLOX_AGENT_PRIVATE_KEY, BLOX_ACCOUNT_ADDRESS, ENS_PARENT_NAME',
    );
    const badSecret = 'not-a-valid-secret-12345';
    let caught = '';
    try {
      readGovernanceEnv(
        { requireAccount: false },
        {
          SEPOLIA_RPC_URL: 'https://rpc.example.invalid',
          BLOX_OWNER_PRIVATE_KEY: badSecret,
          BLOX_AGENT_PRIVATE_KEY: AGENT_KEY,
          ENS_PARENT_NAME: PARENT_NAME,
        },
      );
    } catch (e) {
      caught = (e as Error).message;
    }
    expect(caught).toContain('BLOX_OWNER_PRIVATE_KEY');
    expect(caught).not.toContain(badSecret);
  });

  it('supports keyless readGovernanceSnapshot, dnsDecode, and describe() ensName', async () => {
    const { fake, publicClient, gov } = setupConfiguredChain();
    await ensureAccountConfigured({
      publicClient,
      chain: sepolia,
      account: ACCOUNT_ADDR,
      gate: GATE_ADDR,
      owner: makeMockSigner(OWNER_KEY, fake.transport()),
      broadcaster: makeMockSigner(BROADCASTER_KEY, fake.transport()),
      agentAddress: makeMockSigner(AGENT_KEY, fake.transport()).account.address,
    });
    const proposed = await gov.proposePolicyChange({ role: 'planner', active: true, maxUsdPerPlan: 3000 });
    expect(proposed.status).toBe('PENDING');

    const snap = await readGovernanceSnapshot({
      publicClient,
      chain: sepolia,
      account: ACCOUNT_ADDR,
      gate: GATE_ADDR,
      parentName: PARENT_NAME,
    });
    expect(snap.revokeOpen).toBe(true);
    expect(snap.setPolicyOpen).toBe(true);
    expect(snap.rawSetTextBlocked).toBe(true);
    expect(snap.pending).toHaveLength(1);
    expect(snap.pending[0]!.ensName).toBe('planner.ballast.eth');
    expect(snap.pending[0]!.action).toBe('setPolicy');
    expect(dnsDecode(dnsEncode('planner.ballast.eth'))).toBe('planner.ballast.eth');
  });
});
