/**
 * In-memory mock of a Sepolia Bloxchain BasicAccount (GuardController + RuntimeRBAC + EngineBlox)
 * paired with BallastPolicyGate and ENSv2 text storage, behind a viem `custom()` transport.
 *
 * Handles JSON-RPC calls issued by viem + @bloxchain/sdk:
 * - eth_chainId, eth_blockNumber, eth_getBlockByNumber, eth_getTransactionCount, eth_estimateGas,
 *   eth_gasPrice, eth_maxPriorityFeePerGas, eth_feeHistory, eth_getCode
 * - eth_call (simulation + replay at blockNumber - 1n for explainMined)
 * - eth_sendRawTransaction (verifies tx signature, applies or mines reverted receipt)
 * - eth_getTransactionByHash, eth_getTransactionReceipt
 */
import {
  ALL_ERROR_ABI,
  ENGINE_BLOX_EVENTS_ABI,
  EngineBlox,
  GUARD_CONTROLLER_FUNCTION_SELECTORS as GC,
  GUARD_CONTROLLER_OPERATION_TYPES,
  GuardConfigActionType,
  META_TX_DOMAIN_NAME,
  META_TX_PRIMARY_TYPE,
  META_TX_TYPES,
  RUNTIME_RBAC_FUNCTION_SELECTORS as RBAC,
  RUNTIME_RBAC_OPERATION_TYPES,
  RoleConfigActionType,
  TxAction,
  TxStatus,
  buildTypedDataMessage,
  createUint16Bitmap,
  type MetaTransaction,
  type MetaTxParams,
  type TxRecord,
} from '@bloxchain/sdk';
import {
  baseStateMachineAbi,
  guardControllerAbi,
  runtimeRBACAbi,
} from '@bloxchain/sdk/abi';
import {
  createPublicClient,
  createWalletClient,
  custom,
  decodeAbiParameters,
  decodeFunctionData,
  encodeAbiParameters,
  encodeErrorResult,
  encodeEventTopics,
  encodeFunctionResult,
  hashTypedData,
  hexToBytes,
  keccak256,
  numberToHex,
  parseAbiParameters,
  parseTransaction,
  recoverAddress,
  recoverTransactionAddress,
  toHex,
  zeroAddress,
  zeroHash,
  type Address,
  type Chain,
  type Hex,
  type PublicClient,
  type TransactionReceipt,
  type TransactionSerialized,
  type Transport,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import {
  BROADCASTER_ROLE,
  OWNER_ROLE,
  REVOKE_SELECTOR,
  SET_POLICY_SELECTOR,
} from '../src/roles.js';
import { ballastPolicyGateAbi } from '../src/generated/contracts.js';
import { TRANSACTION_EVENT_TOPIC, type Signer } from '../src/governance.js';

const ACCOUNT_ABI = [...guardControllerAbi, ...runtimeRBACAbi, ...baseStateMachineAbi] as const;

class MockRpcError extends Error {
  constructor(
    public readonly code: number,
    message: string,
    public readonly data?: Hex,
  ) {
    super(message);
  }
}

interface StoredSchema {
  functionSignature: string;
  functionSelector: Hex;
  operationType: Hex;
  operationName: string;
  supportedActionsBitmap: number;
  enforceHandlerRelations: boolean;
  isProtected: boolean;
  isGrantRevocable: boolean;
  handlerForSelectors: Hex[];
}

interface StoredRole {
  roleName: string;
  roleHash: Hex;
  maxWallets: bigint;
  isProtected: boolean;
  wallets: Set<string>;
  permissions: Map<string, { functionSelector: Hex; grantedActionsBitmap: number; handlerForSelectors: Hex[] }>;
}

interface MinedRecord {
  hash: Hex;
  blockNumber: bigint;
  from: Address;
  to: Address;
  input: Hex;
  gas: bigint;
  value: bigint;
  receipt: Record<string, unknown>;
}

function dnsDecode(hex: Hex): string {
  const b = hexToBytes(hex);
  const labels: string[] = [];
  let i = 0;
  while (i < b.length && b[i] !== 0) {
    const len = b[i]!;
    labels.push(new TextDecoder().decode(b.slice(i + 1, i + 1 + len)));
    i += len + 1;
  }
  return labels.join('.');
}

function encodeCustomError(errorName: string, args: unknown[] = []): Hex {
  return encodeErrorResult({ abi: ALL_ERROR_ABI, errorName, args } as never);
}

function revertError(errorName: string, args: unknown[] = []): MockRpcError {
  return new MockRpcError(3, `execution reverted: ${errorName}`, encodeCustomError(errorName, args));
}

export class FakeBloxchain {
  chainId: number;
  blockNumber = 100n;
  timestamp = 1_764_850_000n;
  timeLockPeriodSec = 86_400n;
  txCounter = 0n;

  readonly accountAddress: Address;
  readonly gateAddress: Address;
  readonly parentDns: Hex;

  schemas = new Map<string, StoredSchema>();
  whitelists = new Map<string, Set<string>>();
  roles = new Map<string, StoredRole>();
  walletRoles = new Map<string, Set<string>>();
  signerNonces = new Map<string, bigint>();
  txRecords = new Map<bigint, TxRecord>();
  ensTexts = new Map<string, Map<string, string>>();
  nonces = new Map<string, number>();
  mined = new Map<string, MinedRecord>();
  // Tracks snapshots of revert error for replay eth_call at blockNumber - 1n
  revertedCalls = new Map<string, MockRpcError>();

  constructor(opts: {
    accountAddress: Address;
    gateAddress: Address;
    ownerAddress: Address;
    broadcasterAddress: Address;
    parentDns: Hex;
    chainId?: number;
  }) {
    this.chainId = opts.chainId ?? sepolia.id;
    this.accountAddress = opts.accountAddress;
    this.gateAddress = opts.gateAddress;
    this.parentDns = opts.parentDns;

    // Seed built-in schemas & protected roles matching GuardControllerDefinitions + RuntimeRBACDefinitions
    this.seedBuiltInRole('OWNER_ROLE', OWNER_ROLE, 1n, opts.ownerAddress);
    this.seedBuiltInRole('BROADCASTER_ROLE', BROADCASTER_ROLE, 3n, opts.broadcasterAddress);
    this.seedBuiltInSchemasAndPermissions();
  }

  private seedBuiltInRole(roleName: string, roleHash: Hex, maxWallets: bigint, wallet: Address): void {
    const role: StoredRole = {
      roleName,
      roleHash,
      maxWallets,
      isProtected: true,
      wallets: new Set([wallet.toLowerCase()]),
      permissions: new Map(),
    };
    this.roles.set(roleHash.toLowerCase(), role);
    this.addWalletRoleIndex(wallet, roleHash);
  }

  private addWalletRoleIndex(wallet: Address, roleHash: Hex): void {
    const k = wallet.toLowerCase();
    if (!this.walletRoles.has(k)) this.walletRoles.set(k, new Set());
    this.walletRoles.get(k)!.add(roleHash.toLowerCase());
  }

  private seedBuiltInSchemasAndPermissions(): void {
    const reg = (
      selector: Hex,
      sig: string,
      opName: string,
      opType: Hex,
      actions: TxAction[],
      enforceHandlerRelations: boolean,
      handlers: Hex[],
    ) => {
      this.schemas.set(selector.toLowerCase(), {
        functionSignature: sig,
        functionSelector: selector,
        operationType: opType,
        operationName: opName,
        supportedActionsBitmap: EngineBlox.createBitmapFromActions(actions),
        enforceHandlerRelations,
        isProtected: true,
        isGrantRevocable: false,
        handlerForSelectors: handlers,
      });
    };

    const ctrlOp = GUARD_CONTROLLER_OPERATION_TYPES.CONTROLLER_OPERATION as Hex;
    const ctrlBatch = GUARD_CONTROLLER_OPERATION_TYPES.CONTROLLER_CONFIG_BATCH as Hex;
    const rbacBatch = RUNTIME_RBAC_OPERATION_TYPES.ROLE_CONFIG_BATCH as Hex;

    reg(GC.EXECUTE_WITH_TIMELOCK_SELECTOR as Hex, 'executeWithTimeLock(...)', 'CONTROLLER_OPERATION', ctrlOp, [TxAction.EXECUTE_TIME_DELAY_REQUEST], false, [GC.EXECUTE_WITH_TIMELOCK_SELECTOR as Hex]);
    reg(GC.APPROVE_TIMELOCK_EXECUTION_SELECTOR as Hex, 'approveTimeLockExecution(uint256)', 'CONTROLLER_OPERATION', ctrlOp, [TxAction.EXECUTE_TIME_DELAY_APPROVE], false, [GC.APPROVE_TIMELOCK_EXECUTION_SELECTOR as Hex]);
    reg(GC.CANCEL_TIMELOCK_EXECUTION_SELECTOR as Hex, 'cancelTimeLockExecution(uint256)', 'CONTROLLER_OPERATION', ctrlOp, [TxAction.EXECUTE_TIME_DELAY_CANCEL], false, [GC.CANCEL_TIMELOCK_EXECUTION_SELECTOR as Hex]);
    reg(GC.APPROVE_TIMELOCK_EXECUTION_META_SELECTOR as Hex, 'approveTimeLockExecutionWithMetaTx(...)', 'CONTROLLER_OPERATION', ctrlOp, [TxAction.SIGN_META_APPROVE, TxAction.EXECUTE_META_APPROVE], false, [GC.APPROVE_TIMELOCK_EXECUTION_META_SELECTOR as Hex]);
    reg(GC.CANCEL_TIMELOCK_EXECUTION_META_SELECTOR as Hex, 'cancelTimeLockExecutionWithMetaTx(...)', 'CONTROLLER_OPERATION', ctrlOp, [TxAction.SIGN_META_CANCEL, TxAction.EXECUTE_META_CANCEL], false, [GC.CANCEL_TIMELOCK_EXECUTION_META_SELECTOR as Hex]);
    reg(GC.REQUEST_AND_APPROVE_EXECUTION_SELECTOR as Hex, 'requestAndApproveExecution(...)', 'CONTROLLER_OPERATION', ctrlOp, [TxAction.SIGN_META_REQUEST_AND_APPROVE, TxAction.EXECUTE_META_REQUEST_AND_APPROVE], false, [GC.REQUEST_AND_APPROVE_EXECUTION_SELECTOR as Hex]);
    reg(GC.GUARD_CONFIG_BATCH_META_SELECTOR as Hex, 'guardConfigBatchRequestAndApprove(...)', 'CONTROLLER_CONFIG_BATCH', ctrlBatch, [TxAction.SIGN_META_REQUEST_AND_APPROVE, TxAction.EXECUTE_META_REQUEST_AND_APPROVE], true, [GC.GUARD_CONFIG_BATCH_EXECUTE_SELECTOR as Hex]);
    reg(GC.GUARD_CONFIG_BATCH_EXECUTE_SELECTOR as Hex, 'executeGuardConfigBatch((uint8,bytes)[])', 'CONTROLLER_CONFIG_BATCH', ctrlBatch, [TxAction.SIGN_META_REQUEST_AND_APPROVE, TxAction.EXECUTE_META_REQUEST_AND_APPROVE], false, [GC.GUARD_CONFIG_BATCH_EXECUTE_SELECTOR as Hex]);
    reg(RBAC.ROLE_CONFIG_BATCH_META_SELECTOR as Hex, 'roleConfigBatchRequestAndApprove(...)', 'ROLE_CONFIG_BATCH', rbacBatch, [TxAction.SIGN_META_REQUEST_AND_APPROVE, TxAction.EXECUTE_META_REQUEST_AND_APPROVE], true, [RBAC.ROLE_CONFIG_BATCH_EXECUTE_SELECTOR as Hex]);
    reg(RBAC.ROLE_CONFIG_BATCH_EXECUTE_SELECTOR as Hex, 'executeRoleConfigBatch((uint8,bytes)[])', 'ROLE_CONFIG_BATCH', rbacBatch, [TxAction.SIGN_META_REQUEST_AND_APPROVE, TxAction.EXECUTE_META_REQUEST_AND_APPROVE], false, [RBAC.ROLE_CONFIG_BATCH_EXECUTE_SELECTOR as Hex]);

    const grantBuiltIn = (roleHash: Hex, selector: Hex, actions: TxAction[], handlers: Hex[] = [selector]) => {
      this.roles.get(roleHash.toLowerCase())!.permissions.set(selector.toLowerCase(), {
        functionSelector: selector,
        grantedActionsBitmap: EngineBlox.createBitmapFromActions(actions),
        handlerForSelectors: handlers,
      });
    };

    grantBuiltIn(OWNER_ROLE, GC.EXECUTE_WITH_TIMELOCK_SELECTOR as Hex, [TxAction.EXECUTE_TIME_DELAY_REQUEST]);
    grantBuiltIn(OWNER_ROLE, GC.APPROVE_TIMELOCK_EXECUTION_SELECTOR as Hex, [TxAction.EXECUTE_TIME_DELAY_APPROVE]);
    grantBuiltIn(OWNER_ROLE, GC.CANCEL_TIMELOCK_EXECUTION_SELECTOR as Hex, [TxAction.EXECUTE_TIME_DELAY_CANCEL]);
    grantBuiltIn(OWNER_ROLE, GC.REQUEST_AND_APPROVE_EXECUTION_SELECTOR as Hex, [TxAction.SIGN_META_REQUEST_AND_APPROVE]);
    grantBuiltIn(OWNER_ROLE, GC.APPROVE_TIMELOCK_EXECUTION_META_SELECTOR as Hex, [TxAction.SIGN_META_APPROVE]);
    grantBuiltIn(OWNER_ROLE, GC.CANCEL_TIMELOCK_EXECUTION_META_SELECTOR as Hex, [TxAction.SIGN_META_CANCEL]);
    grantBuiltIn(OWNER_ROLE, GC.GUARD_CONFIG_BATCH_META_SELECTOR as Hex, [TxAction.SIGN_META_REQUEST_AND_APPROVE], [GC.GUARD_CONFIG_BATCH_EXECUTE_SELECTOR as Hex]);
    grantBuiltIn(OWNER_ROLE, GC.GUARD_CONFIG_BATCH_EXECUTE_SELECTOR as Hex, [TxAction.SIGN_META_REQUEST_AND_APPROVE]);
    grantBuiltIn(OWNER_ROLE, RBAC.ROLE_CONFIG_BATCH_META_SELECTOR as Hex, [TxAction.SIGN_META_REQUEST_AND_APPROVE], [RBAC.ROLE_CONFIG_BATCH_EXECUTE_SELECTOR as Hex]);
    grantBuiltIn(OWNER_ROLE, RBAC.ROLE_CONFIG_BATCH_EXECUTE_SELECTOR as Hex, [TxAction.SIGN_META_REQUEST_AND_APPROVE]);

    grantBuiltIn(BROADCASTER_ROLE, GC.REQUEST_AND_APPROVE_EXECUTION_SELECTOR as Hex, [TxAction.EXECUTE_META_REQUEST_AND_APPROVE]);
    grantBuiltIn(BROADCASTER_ROLE, GC.APPROVE_TIMELOCK_EXECUTION_META_SELECTOR as Hex, [TxAction.EXECUTE_META_APPROVE]);
    grantBuiltIn(BROADCASTER_ROLE, GC.CANCEL_TIMELOCK_EXECUTION_META_SELECTOR as Hex, [TxAction.EXECUTE_META_CANCEL]);
    grantBuiltIn(BROADCASTER_ROLE, GC.GUARD_CONFIG_BATCH_META_SELECTOR as Hex, [TxAction.EXECUTE_META_REQUEST_AND_APPROVE], [GC.GUARD_CONFIG_BATCH_EXECUTE_SELECTOR as Hex]);
    grantBuiltIn(BROADCASTER_ROLE, GC.GUARD_CONFIG_BATCH_EXECUTE_SELECTOR as Hex, [TxAction.EXECUTE_META_REQUEST_AND_APPROVE]);
    grantBuiltIn(BROADCASTER_ROLE, RBAC.ROLE_CONFIG_BATCH_META_SELECTOR as Hex, [TxAction.EXECUTE_META_REQUEST_AND_APPROVE], [RBAC.ROLE_CONFIG_BATCH_EXECUTE_SELECTOR as Hex]);
    grantBuiltIn(BROADCASTER_ROLE, RBAC.ROLE_CONFIG_BATCH_EXECUTE_SELECTOR as Hex, [TxAction.EXECUTE_META_REQUEST_AND_APPROVE]);
  }

  hasAnyRole(wallet?: Address): boolean {
    if (!wallet) return false;
    return (this.walletRoles.get(wallet.toLowerCase())?.size ?? 0) > 0;
  }

  hasActionPermission(wallet: Address, selector: Hex, action: TxAction): boolean {
    const roleSet = this.walletRoles.get(wallet.toLowerCase());
    if (!roleSet) return false;
    for (const r of roleSet) {
      const role = this.roles.get(r);
      const perm = role?.permissions.get(selector.toLowerCase());
      if (perm && EngineBlox.hasActionInBitmap(createUint16Bitmap(perm.grantedActionsBitmap), action)) {
        return true;
      }
    }
    return false;
  }

  private validateExecutionAndHandlerPermissions(
    wallet: Address,
    executionSelector: Hex,
    handlerSelector: Hex,
    action: TxAction,
  ): void {
    if (!this.schemas.has(executionSelector.toLowerCase())) {
      throw revertError('ResourceNotFound', [executionSelector.padEnd(66, '0') as Hex]);
    }
    if (!this.schemas.has(handlerSelector.toLowerCase())) {
      throw revertError('ResourceNotFound', [handlerSelector.padEnd(66, '0') as Hex]);
    }
    if (!this.hasActionPermission(wallet, executionSelector, action)) {
      throw revertError('NoPermission', [wallet]);
    }
    if (!this.hasActionPermission(wallet, handlerSelector, action)) {
      throw revertError('NoPermission', [wallet]);
    }
    const handlerSchema = this.schemas.get(handlerSelector.toLowerCase())!;
    if (handlerSchema.enforceHandlerRelations) {
      const ok = handlerSchema.handlerForSelectors.some(
        (h) => h.toLowerCase() === executionSelector.toLowerCase(),
      );
      if (!ok) {
        throw revertError('HandlerForSelectorMismatch', [executionSelector, handlerSelector]);
      }
    }
  }

  private validateTargetWhitelist(executionSelector: Hex, target: Address): void {
    if (target.toLowerCase() === this.accountAddress.toLowerCase()) return;
    const set = this.whitelists.get(executionSelector.toLowerCase());
    if (!set || !set.has(target.toLowerCase())) {
      throw revertError('TargetNotWhitelisted', [target, executionSelector]);
    }
  }

  private computeDigest(record: TxRecord, params: MetaTxParams, data: Hex): Hex {
    const metaTx: MetaTransaction = {
      txRecord: record,
      params,
      message: zeroHash,
      signature: '0x',
      data,
    };
    return hashTypedData({
      domain: {
        name: META_TX_DOMAIN_NAME,
        version: EngineBlox.VERSION,
        chainId: Number(params.chainId),
        verifyingContract: this.accountAddress,
      },
      types: META_TX_TYPES,
      primaryType: META_TX_PRIMARY_TYPE,
      message: buildTypedDataMessage(metaTx) as never,
    });
  }

  private emptyPayment() {
    return {
      recipient: zeroAddress,
      nativeTokenAmount: 0n,
      erc20TokenAddress: zeroAddress,
      erc20TokenAmount: 0n,
    };
  }

  private async verifyMetaTx(metaTx: MetaTransaction, expectedSignAction: TxAction): Promise<void> {
    if (Number(metaTx.params.action) !== Number(expectedSignAction)) {
      throw revertError('InvalidOperation', [metaTx.params.signer]);
    }
    if (Number(metaTx.params.chainId) !== this.chainId) {
      throw revertError('ChainIdMismatch', [metaTx.params.chainId, BigInt(this.chainId)]);
    }
    if (metaTx.params.deadline <= this.timestamp) {
      throw revertError('MetaTxExpired', [metaTx.params.deadline, this.timestamp]);
    }
    const expectedNonce = this.signerNonces.get(metaTx.params.signer.toLowerCase()) ?? 0n;
    if (metaTx.params.nonce !== expectedNonce) {
      throw revertError('InvalidNonce', [metaTx.params.nonce, expectedNonce]);
    }
    if (metaTx.params.handlerContract.toLowerCase() !== this.accountAddress.toLowerCase()) {
      throw revertError('MetaTxHandlerContractMismatch', [metaTx.params.handlerContract, this.accountAddress]);
    }
    this.validateExecutionAndHandlerPermissions(
      metaTx.params.signer,
      metaTx.txRecord.params.executionSelector,
      metaTx.params.handlerSelector,
      expectedSignAction,
    );
    const recovered = await recoverAddress({
      hash: metaTx.message,
      signature: metaTx.signature,
    });
    if (recovered.toLowerCase() !== metaTx.params.signer.toLowerCase()) {
      throw revertError('InvalidSignature', [metaTx.signature]);
    }
  }

  private executeInnerTarget(target: Address, executionSelector: Hex, executionParams: Hex): void {
    if (target.toLowerCase() === this.accountAddress.toLowerCase()) {
      if (executionSelector.toLowerCase() === (GC.GUARD_CONFIG_BATCH_EXECUTE_SELECTOR as Hex).toLowerCase()) {
        const [actions] = decodeAbiParameters(
          parseAbiParameters('(uint8 actionType, bytes data)[]'),
          executionParams,
        );
        for (const a of actions) this.applyGuardAction(a.actionType, a.data);
        return;
      }
      if (executionSelector.toLowerCase() === (RBAC.ROLE_CONFIG_BATCH_EXECUTE_SELECTOR as Hex).toLowerCase()) {
        const [actions] = decodeAbiParameters(
          parseAbiParameters('(uint8 actionType, bytes data)[]'),
          executionParams,
        );
        for (const a of actions) this.applyRoleAction(a.actionType, a.data);
        return;
      }
      throw revertError('InternalFunctionNotAccessible', [executionSelector]);
    }

    if (target.toLowerCase() !== this.gateAddress.toLowerCase()) {
      throw revertError('TargetNotWhitelisted', [target, executionSelector]);
    }

    const calldata = (executionSelector + executionParams.slice(2)) as Hex;
    const decoded = decodeFunctionData({ abi: ballastPolicyGateAbi, data: calldata });
    if (decoded.functionName === 'revokeAgent') {
      const [dnsName, updatedAt] = decoded.args;
      const name = dnsDecode(dnsName);
      this.setEnsText(name, 'ballast.status', 'revoked');
      this.setEnsText(name, 'ballast.updatedAt', updatedAt);
    } else if (decoded.functionName === 'setPolicy') {
      const [dnsName, active, maxUsdPerPlan, updatedAt] = decoded.args;
      const name = dnsDecode(dnsName);
      this.setEnsText(name, 'ballast.status', active ? 'active' : 'revoked');
      this.setEnsText(name, 'ballast.maxUsdPerPlan', maxUsdPerPlan.toString());
      this.setEnsText(name, 'ballast.updatedAt', updatedAt);
    }
  }

  private applyGuardAction(actionType: number, data: Hex): void {
    if (actionType === GuardConfigActionType.REGISTER_FUNCTION) {
      const [sig, opName, supported] = decodeAbiParameters(
        parseAbiParameters('string, string, uint8[]'),
        data,
      );
      const selector = keccak256(toHex(sig)).slice(0, 10) as Hex;
      this.schemas.set(selector.toLowerCase(), {
        functionSignature: sig,
        functionSelector: selector,
        operationType: keccak256(toHex(opName)),
        operationName: opName,
        supportedActionsBitmap: EngineBlox.createBitmapFromActions([...supported] as TxAction[]),
        enforceHandlerRelations: true,
        isProtected: false,
        isGrantRevocable: true,
        handlerForSelectors: [selector],
      });
    } else if (actionType === GuardConfigActionType.ADD_TARGET_TO_WHITELIST) {
      const [selector, target] = decodeAbiParameters(parseAbiParameters('bytes4, address'), data);
      const key = selector.toLowerCase();
      if (!this.whitelists.has(key)) this.whitelists.set(key, new Set());
      this.whitelists.get(key)!.add(target.toLowerCase());
    }
  }

  private applyRoleAction(actionType: number, data: Hex): void {
    if (actionType === RoleConfigActionType.CREATE_ROLE) {
      const [roleName, maxWallets] = decodeAbiParameters(parseAbiParameters('string, uint256'), data);
      const roleHash = keccak256(toHex(roleName));
      this.roles.set(roleHash.toLowerCase(), {
        roleName,
        roleHash,
        maxWallets,
        isProtected: false,
        wallets: new Set(),
        permissions: new Map(),
      });
    } else if (actionType === RoleConfigActionType.ADD_WALLET) {
      const [roleHash, wallet] = decodeAbiParameters(parseAbiParameters('bytes32, address'), data);
      const role = this.roles.get(roleHash.toLowerCase());
      if (!role) throw revertError('ResourceNotFound', [roleHash]);
      role.wallets.add(wallet.toLowerCase());
      this.addWalletRoleIndex(wallet, roleHash);
    } else if (actionType === RoleConfigActionType.ADD_FUNCTION_TO_ROLE) {
      const [roleHash, perm] = decodeAbiParameters(
        parseAbiParameters('bytes32, (bytes4, uint16, bytes4[])'),
        data,
      );
      const role = this.roles.get(roleHash.toLowerCase());
      if (!role) throw revertError('ResourceNotFound', [roleHash]);
      const [selector, bitmap, handlers] = perm;
      const schema = this.schemas.get(selector.toLowerCase());
      if (!schema) throw revertError('ResourceNotFound', [selector.padEnd(66, '0') as Hex]);
      if (schema.enforceHandlerRelations) {
        for (const h of handlers) {
          if (!schema.handlerForSelectors.some((s) => s.toLowerCase() === h.toLowerCase())) {
            throw revertError('HandlerForSelectorMismatch', [schema.handlerForSelectors[0] ?? selector, h]);
          }
        }
      }
      if (role.permissions.has(selector.toLowerCase())) {
        throw revertError('ResourceAlreadyExists', [selector.padEnd(66, '0') as Hex]);
      }
      role.permissions.set(selector.toLowerCase(), {
        functionSelector: selector,
        grantedActionsBitmap: bitmap,
        handlerForSelectors: [...handlers],
      });
    } else if (actionType === RoleConfigActionType.REMOVE_FUNCTION_FROM_ROLE) {
      const [roleHash, selector] = decodeAbiParameters(parseAbiParameters('bytes32, bytes4'), data);
      const role = this.roles.get(roleHash.toLowerCase());
      if (!role) throw revertError('ResourceNotFound', [roleHash]);
      role.permissions.delete(selector.toLowerCase());
    }
  }

  setEnsText(name: string, key: string, value: string): void {
    if (!this.ensTexts.has(name)) this.ensTexts.set(name, new Map());
    this.ensTexts.get(name)!.set(key, value);
  }

  getEnsText(name: string, key: string): string | undefined {
    return this.ensTexts.get(name)?.get(key);
  }

  private emitTransactionEventLog(record: TxRecord): Record<string, unknown> {
    const topics = encodeEventTopics({
      abi: ENGINE_BLOX_EVENTS_ABI,
      eventName: 'TransactionEvent',
      args: {
        txId: record.txId,
        functionHash: record.params.executionSelector,
        requester: record.params.requester,
      },
    });
    const data = encodeAbiParameters(
      parseAbiParameters('uint8 status, address target, bytes32 operationType, bytes32 resultHash'),
      [Number(record.status), record.params.target, record.params.operationType, record.resultHash],
    );
    return {
      address: this.accountAddress,
      blockHash: zeroHash,
      blockNumber: numberToHex(this.blockNumber),
      data,
      logIndex: '0x0',
      removed: false,
      topics: topics as [Hex, ...Hex[]],
      transactionHash: zeroHash,
      transactionIndex: '0x0',
    };
  }

  private async handleAccountWrite(
    from: Address,
    data: Hex,
    mutate: boolean,
  ): Promise<{ logs: Record<string, unknown>[]; returnData: Hex }> {
    const decoded = decodeFunctionData({ abi: ACCOUNT_ABI, data });

    if (decoded.functionName === 'executeWithTimeLock') {
      const [target, value, executionSelector, executionParams, gasLimit, operationType] =
        decoded.args as readonly [Address, bigint, Hex, Hex, bigint, Hex];
      this.validateExecutionAndHandlerPermissions(
        from,
        executionSelector,
        GC.EXECUTE_WITH_TIMELOCK_SELECTOR as Hex,
        TxAction.EXECUTE_TIME_DELAY_REQUEST,
      );
      this.validateTargetWhitelist(executionSelector, target);
      const nextTxId = this.txCounter + 1n;
      const returnData = encodeFunctionResult({
        abi: ACCOUNT_ABI,
        functionName: 'executeWithTimeLock',
        result: nextTxId,
      });
      if (!mutate) return { logs: [], returnData };
      this.txCounter = nextTxId;
      const record: TxRecord = {
        txId: nextTxId,
        releaseTime: this.timestamp + this.timeLockPeriodSec,
        status: TxStatus.PENDING,
        params: {
          requester: from,
          target,
          value,
          gasLimit,
          operationType,
          executionSelector,
          executionParams,
        },
        message: zeroHash,
        resultHash: zeroHash,
        payment: this.emptyPayment(),
      };
      this.txRecords.set(nextTxId, record);
      return { logs: [this.emitTransactionEventLog(record)], returnData };
    }

    if (decoded.functionName === 'approveTimeLockExecution') {
      const [txId] = decoded.args as readonly [bigint];
      const stored = this.txRecords.get(txId);
      if (!stored) throw revertError('ResourceNotFound', [toHex(txId, { size: 32 })]);
      this.validateExecutionAndHandlerPermissions(
        from,
        stored.params.executionSelector,
        GC.APPROVE_TIMELOCK_EXECUTION_SELECTOR as Hex,
        TxAction.EXECUTE_TIME_DELAY_APPROVE,
      );
      if (stored.status !== TxStatus.PENDING) {
        throw revertError('TransactionStatusMismatch', [TxStatus.PENDING, stored.status]);
      }
      this.validateTargetWhitelist(stored.params.executionSelector, stored.params.target);
      if (this.timestamp < stored.releaseTime) {
        throw revertError('BeforeReleaseTime', [stored.releaseTime, this.timestamp]);
      }
      const returnData = encodeFunctionResult({
        abi: ACCOUNT_ABI,
        functionName: 'approveTimeLockExecution',
        result: txId,
      });
      if (!mutate) return { logs: [], returnData };
      this.executeInnerTarget(stored.params.target, stored.params.executionSelector, stored.params.executionParams);
      stored.status = TxStatus.COMPLETED;
      return { logs: [this.emitTransactionEventLog(stored)], returnData };
    }

    if (decoded.functionName === 'cancelTimeLockExecution') {
      const [txId] = decoded.args as readonly [bigint];
      const stored = this.txRecords.get(txId);
      if (!stored) throw revertError('ResourceNotFound', [toHex(txId, { size: 32 })]);
      this.validateExecutionAndHandlerPermissions(
        from,
        stored.params.executionSelector,
        GC.CANCEL_TIMELOCK_EXECUTION_SELECTOR as Hex,
        TxAction.EXECUTE_TIME_DELAY_CANCEL,
      );
      if (stored.status !== TxStatus.PENDING) {
        throw revertError('TransactionStatusMismatch', [TxStatus.PENDING, stored.status]);
      }
      const returnData = encodeFunctionResult({
        abi: ACCOUNT_ABI,
        functionName: 'cancelTimeLockExecution',
        result: txId,
      });
      if (!mutate) return { logs: [], returnData };
      stored.status = TxStatus.CANCELLED;
      return { logs: [this.emitTransactionEventLog(stored)], returnData };
    }

    if (decoded.functionName === 'approveTimeLockExecutionWithMetaTx') {
      const [metaTx] = decoded.args as [MetaTransaction];
      const stored = this.txRecords.get(metaTx.txRecord.txId);
      if (!stored) throw revertError('ResourceNotFound', [toHex(metaTx.txRecord.txId, { size: 32 })]);
      this.validateExecutionAndHandlerPermissions(
        from,
        metaTx.txRecord.params.executionSelector,
        metaTx.params.handlerSelector,
        TxAction.EXECUTE_META_APPROVE,
      );
      if (stored.status !== TxStatus.PENDING) {
        throw revertError('TransactionStatusMismatch', [TxStatus.PENDING, stored.status]);
      }
      this.validateTargetWhitelist(stored.params.executionSelector, stored.params.target);
      await this.verifyMetaTx(metaTx, TxAction.SIGN_META_APPROVE);
      const returnData = encodeFunctionResult({
        abi: ACCOUNT_ABI,
        functionName: 'approveTimeLockExecutionWithMetaTx',
        result: stored.txId,
      });
      if (!mutate) return { logs: [], returnData };
      const signerKey = metaTx.params.signer.toLowerCase();
      this.signerNonces.set(signerKey, (this.signerNonces.get(signerKey) ?? 0n) + 1n);
      this.executeInnerTarget(stored.params.target, stored.params.executionSelector, stored.params.executionParams);
      stored.status = TxStatus.COMPLETED;
      return { logs: [this.emitTransactionEventLog(stored)], returnData };
    }

    if (
      decoded.functionName === 'requestAndApproveExecution' ||
      decoded.functionName === 'guardConfigBatchRequestAndApprove' ||
      decoded.functionName === 'roleConfigBatchRequestAndApprove'
    ) {
      const [metaTx] = decoded.args as [MetaTransaction];
      if (
        (decoded.functionName === 'guardConfigBatchRequestAndApprove' ||
          decoded.functionName === 'roleConfigBatchRequestAndApprove') &&
        !this.roles.get(BROADCASTER_ROLE.toLowerCase())?.wallets.has(from.toLowerCase())
      ) {
        throw revertError('NoPermission', [from]);
      }
      if (metaTx.txRecord.txId !== 0n) {
        throw revertError('TransactionIdMismatch', [0n, metaTx.txRecord.txId]);
      }
      this.validateExecutionAndHandlerPermissions(
        from,
        metaTx.txRecord.params.executionSelector,
        metaTx.params.handlerSelector,
        TxAction.EXECUTE_META_REQUEST_AND_APPROVE,
      );
      this.validateTargetWhitelist(metaTx.txRecord.params.executionSelector, metaTx.txRecord.params.target);
      await this.verifyMetaTx(metaTx, TxAction.SIGN_META_REQUEST_AND_APPROVE);
      const nextTxId = this.txCounter + 1n;
      const returnData = encodeFunctionResult({
        abi: ACCOUNT_ABI,
        functionName: decoded.functionName,
        result: nextTxId,
      });
      if (!mutate) return { logs: [], returnData };
      const signerKey = metaTx.params.signer.toLowerCase();
      this.signerNonces.set(signerKey, (this.signerNonces.get(signerKey) ?? 0n) + 1n);
      this.txCounter = nextTxId;
      const record: TxRecord = {
        ...metaTx.txRecord,
        txId: nextTxId,
        releaseTime: this.timestamp,
        status: TxStatus.COMPLETED,
        resultHash: zeroHash,
      };
      this.executeInnerTarget(
        record.params.target,
        record.params.executionSelector,
        record.params.executionParams,
      );
      this.txRecords.set(nextTxId, record);
      return { logs: [this.emitTransactionEventLog(record)], returnData };
    }

    throw new MockRpcError(-32601, `unhandled write function ${decoded.functionName}`);
  }

  private handleAccountRead(from: Address | undefined, data: Hex): Hex {
    const decoded = decodeFunctionData({ abi: ACCOUNT_ABI, data });

    if (decoded.functionName === 'protocolVersion') {
      return encodeFunctionResult({ abi: ACCOUNT_ABI, functionName: 'protocolVersion', result: EngineBlox.VERSION });
    }
    if (decoded.functionName === 'owner') {
      const ownerWallets = [...(this.roles.get(OWNER_ROLE.toLowerCase())?.wallets ?? [])] as Address[];
      return encodeFunctionResult({ abi: ACCOUNT_ABI, functionName: 'owner', result: ownerWallets[0] ?? zeroAddress });
    }
    if (decoded.functionName === 'getBroadcasters') {
      const broadcasters = [...(this.roles.get(BROADCASTER_ROLE.toLowerCase())?.wallets ?? [])] as Address[];
      return encodeFunctionResult({ abi: ACCOUNT_ABI, functionName: 'getBroadcasters', result: broadcasters });
    }
    if (decoded.functionName === 'getTimeLockPeriodSec') {
      return encodeFunctionResult({ abi: ACCOUNT_ABI, functionName: 'getTimeLockPeriodSec', result: this.timeLockPeriodSec });
    }
    if (decoded.functionName === 'getAuthorizedWallets') {
      const [roleHash] = decoded.args as readonly [Hex];
      const wallets = [...(this.roles.get(roleHash.toLowerCase())?.wallets ?? [])] as Address[];
      return encodeFunctionResult({ abi: ACCOUNT_ABI, functionName: 'getAuthorizedWallets', result: wallets });
    }
    if (decoded.functionName === 'createMetaTxParams') {
      const [handlerContract, handlerSelector, action, deadlineDuration, maxGasPrice, signer] =
        decoded.args as readonly [Address, Hex, TxAction, bigint, bigint, Address];
      const signerNonce = this.signerNonces.get(signer.toLowerCase()) ?? 0n;
      const result: MetaTxParams = {
        chainId: BigInt(this.chainId),
        nonce: signerNonce,
        handlerContract,
        handlerSelector,
        action,
        deadline: this.timestamp + deadlineDuration,
        maxGasPrice,
        signer,
      };
      return encodeFunctionResult({ abi: ACCOUNT_ABI, functionName: 'createMetaTxParams', result });
    }
    if (decoded.functionName === 'generateUnsignedMetaTransactionForNew') {
      const [requester, target, value, gasLimit, operationType, executionSelector, executionParams, metaTxParams] =
        decoded.args as readonly [Address, Address, bigint, bigint, Hex, Hex, Hex, MetaTxParams];
      const txRecord: TxRecord = {
        txId: 0n,
        releaseTime: 0n,
        status: TxStatus.UNDEFINED,
        params: { requester, target, value, gasLimit, operationType, executionSelector, executionParams },
        message: zeroHash,
        resultHash: zeroHash,
        payment: this.emptyPayment(),
      };
      const message = this.computeDigest(txRecord, metaTxParams, '0x');
      return encodeFunctionResult({
        abi: ACCOUNT_ABI,
        functionName: 'generateUnsignedMetaTransactionForNew',
        result: { txRecord, params: metaTxParams, message, signature: '0x', data: '0x' },
      });
    }
    if (decoded.functionName === 'generateUnsignedMetaTransactionForExisting') {
      const [txId, metaTxParams] = decoded.args as readonly [bigint, MetaTxParams];
      const stored = this.txRecords.get(txId);
      if (!stored) throw revertError('ResourceNotFound', [toHex(txId, { size: 32 })]);
      const message = this.computeDigest(stored, metaTxParams, '0x');
      return encodeFunctionResult({
        abi: ACCOUNT_ABI,
        functionName: 'generateUnsignedMetaTransactionForExisting',
        result: { txRecord: stored, params: metaTxParams, message, signature: '0x', data: '0x' },
      });
    }

    // Permissioned views require a role holder
    if (
      decoded.functionName === 'getPendingTransactions' ||
      decoded.functionName === 'getTransaction' ||
      decoded.functionName === 'getFunctionSchema' ||
      decoded.functionName === 'getFunctionWhitelistTargets' ||
      decoded.functionName === 'getActiveRolePermissions' ||
      decoded.functionName === 'getRole'
    ) {
      if (!this.hasAnyRole(from)) {
        throw revertError('NoPermission', [from ?? zeroAddress]);
      }
    }

    if (decoded.functionName === 'getPendingTransactions') {
      const pending = [...this.txRecords.values()]
        .filter((r) => r.status === TxStatus.PENDING)
        .map((r) => r.txId);
      return encodeFunctionResult({ abi: ACCOUNT_ABI, functionName: 'getPendingTransactions', result: pending });
    }
    if (decoded.functionName === 'getTransaction') {
      const [txId] = decoded.args as readonly [bigint];
      const stored = this.txRecords.get(txId);
      if (!stored) throw revertError('ResourceNotFound', [toHex(txId, { size: 32 })]);
      return encodeFunctionResult({ abi: ACCOUNT_ABI, functionName: 'getTransaction', result: stored });
    }
    if (decoded.functionName === 'getFunctionSchema') {
      const [selector] = decoded.args as readonly [Hex];
      const schema = this.schemas.get(selector.toLowerCase());
      if (!schema) throw revertError('ResourceNotFound', [selector.padEnd(66, '0') as Hex]);
      return encodeFunctionResult({ abi: ACCOUNT_ABI, functionName: 'getFunctionSchema', result: schema });
    }
    if (decoded.functionName === 'getFunctionWhitelistTargets') {
      const [selector] = decoded.args as readonly [Hex];
      const set = this.whitelists.get(selector.toLowerCase());
      const list = set ? ([...set] as Address[]) : [];
      return encodeFunctionResult({ abi: ACCOUNT_ABI, functionName: 'getFunctionWhitelistTargets', result: list });
    }
    if (decoded.functionName === 'getActiveRolePermissions') {
      const [roleHash] = decoded.args as readonly [Hex];
      const role = this.roles.get(roleHash.toLowerCase());
      if (!role) throw revertError('ResourceNotFound', [roleHash]);
      return encodeFunctionResult({
        abi: ACCOUNT_ABI,
        functionName: 'getActiveRolePermissions',
        result: [...role.permissions.values()],
      });
    }
    if (decoded.functionName === 'getRole') {
      const [roleHash] = decoded.args as readonly [Hex];
      const role = this.roles.get(roleHash.toLowerCase());
      if (!role) throw revertError('ResourceNotFound', [roleHash]);
      return encodeFunctionResult({
        abi: ACCOUNT_ABI,
        functionName: 'getRole',
        result: [role.roleName, role.roleHash, role.maxWallets, BigInt(role.wallets.size), role.isProtected],
      });
    }
    if (decoded.functionName === 'hasRole') {
      const [roleHash, wallet] = decoded.args as readonly [Hex, Address];
      const role = this.roles.get(roleHash.toLowerCase());
      if (!role) throw revertError('ResourceNotFound', [roleHash]);
      return encodeFunctionResult({
        abi: ACCOUNT_ABI,
        functionName: 'hasRole',
        result: role.wallets.has(wallet.toLowerCase()),
      });
    }

    throw new MockRpcError(-32601, `unhandled read function ${decoded.functionName}`);
  }

  transport(): Transport {
    return custom(
      {
        request: async ({ method, params }) => {
        const p = (params ?? []) as unknown[];
        switch (method) {
          case 'eth_chainId':
            return numberToHex(this.chainId);
          case 'eth_blockNumber':
            return numberToHex(this.blockNumber);
          case 'eth_getBlockByNumber':
            return {
              number: numberToHex(this.blockNumber),
              hash: zeroHash,
              parentHash: zeroHash,
              timestamp: numberToHex(this.timestamp),
              gasLimit: numberToHex(30_000_000n),
              baseFeePerGas: numberToHex(1_000_000_000n),
              transactions: [],
            };
          case 'eth_getTransactionCount': {
            const addr = String(p[0] ?? '').toLowerCase();
            return numberToHex(this.nonces.get(addr) ?? 0);
          }
          case 'eth_gasPrice':
            return numberToHex(2_000_000_000n);
          case 'eth_maxPriorityFeePerGas':
            return numberToHex(1_000_000_000n);
          case 'eth_feeHistory':
            return {
              oldestBlock: numberToHex(this.blockNumber),
              baseFeePerGas: [numberToHex(1_000_000_000n), numberToHex(1_000_000_000n)],
              gasUsedRatio: [0.5],
              reward: [[numberToHex(1_000_000_000n)]],
            };
          case 'eth_getCode':
            return '0x60016001';
          case 'eth_estimateGas':
            return numberToHex(250_000n);
          case 'eth_call': {
            const tx = p[0] as { from?: Address; to?: Address; data?: Hex };
            const blockTag = p[1] as string | undefined;
            if (!tx.to || !tx.data) return '0x';
            if (tx.to.toLowerCase() === this.gateAddress.toLowerCase()) {
              const gateDecoded = decodeFunctionData({ abi: ballastPolicyGateAbi, data: tx.data });
              if (gateDecoded.functionName === 'resolver') {
                return encodeFunctionResult({
                  abi: ballastPolicyGateAbi,
                  functionName: 'resolver',
                  result: this.gateAddress,
                });
              }
            }
            if (tx.to.toLowerCase() !== this.accountAddress.toLowerCase()) {
              throw new MockRpcError(3, `unexpected eth_call target ${tx.to}`);
            }
            // If replaying a reverted tx at blockNumber - 1n, throw its recorded revert error
            if (blockTag && blockTag !== 'latest') {
              const recordedErr = this.revertedCalls.get(`${tx.from?.toLowerCase()}:${tx.data}`);
              if (recordedErr) throw recordedErr;
            }
            try {
              return this.handleAccountRead(tx.from, tx.data);
            } catch (err) {
              if (err instanceof MockRpcError && err.code !== -32601) throw err;
              // Could be simulateContract calling a write method
              const res = await this.handleAccountWrite(tx.from ?? zeroAddress, tx.data, false);
              return res.returnData;
            }
          }
          case 'eth_sendRawTransaction': {
            const raw = p[0] as Hex;
            const parsed = parseTransaction(raw);
            const from = await recoverTransactionAddress({
              serializedTransaction: raw as TransactionSerialized,
            });
            const to = parsed.to!;
            const input = (parsed.data ?? '0x') as Hex;
            const gas = parsed.gas ?? 600_000n;
            const value = parsed.value ?? 0n;
            const hash = keccak256(raw);
            const nonceKey = from.toLowerCase();
            this.nonces.set(nonceKey, (this.nonces.get(nonceKey) ?? 0) + 1);
            this.blockNumber += 1n;
            this.timestamp += 12n;

            let status: 'success' | 'reverted' = 'success';
            let logs: Record<string, unknown>[] = [];
            try {
              const res = await this.handleAccountWrite(from, input, true);
              logs = res.logs;
              for (const l of logs) l.transactionHash = hash;
            } catch (err) {
              status = 'reverted';
              if (err instanceof MockRpcError) {
                this.revertedCalls.set(`${from.toLowerCase()}:${input}`, err);
              }
            }

            const receipt = {
              blockHash: zeroHash,
              blockNumber: numberToHex(this.blockNumber),
              contractAddress: null,
              cumulativeGasUsed: numberToHex(120_000n),
              effectiveGasPrice: numberToHex(1_000_000_000n),
              from,
              gasUsed: numberToHex(120_000n),
              logs,
              logsBloom: `0x${'0'.repeat(512)}` as Hex,
              status: status === 'success' ? '0x1' : '0x0',
              to,
              transactionHash: hash,
              transactionIndex: '0x0',
              type: '0x2',
            };
            this.mined.set(hash.toLowerCase(), {
              hash,
              blockNumber: this.blockNumber,
              from,
              to,
              input,
              gas,
              value,
              receipt,
            });
            return hash;
          }
          case 'eth_getTransactionReceipt': {
            const hash = String(p[0] ?? '').toLowerCase();
            return this.mined.get(hash)?.receipt ?? null;
          }
          case 'eth_getTransactionByHash': {
            const hash = String(p[0] ?? '').toLowerCase();
            const rec = this.mined.get(hash);
            if (!rec) return null;
            return {
              hash: rec.hash,
              blockHash: zeroHash,
              blockNumber: numberToHex(rec.blockNumber),
              from: rec.from,
              to: rec.to,
              input: rec.input,
              gas: numberToHex(rec.gas),
              value: numberToHex(rec.value),
              transactionIndex: '0x0',
              nonce: '0x0',
              v: '0x0',
              r: zeroHash,
              s: zeroHash,
            };
          }
          default:
            throw new MockRpcError(-32601, `unsupported RPC method ${method}`);
        }
      },
    },
    { retryCount: 0 },
    );
  }
}

export function makeMockSigner(privateKey: Hex, transport: Transport, chain: Chain = sepolia): Signer {
  const account = privateKeyToAccount(privateKey);
  const wallet = createWalletClient({ chain, transport, account });
  return { wallet, account };
}

export function makeMockPublicClient(transport: Transport, chain: Chain = sepolia): PublicClient {
  return createPublicClient({ chain, transport, pollingInterval: 10 });
}

export { TRANSACTION_EVENT_TOPIC };
