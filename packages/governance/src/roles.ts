/**
 * The governance policy, as data. deploy.ts applies it; DESIGN.md explains it.
 *
 * Bloxchain facts this relies on (see FACTS.md):
 * - The guard checks (target, selector) only, never calldata → two gate functions, two selectors.
 * - A runtime-registered selector gets enforceHandlerRelations=true with handlerForSelectors=[self],
 *   so its grants must self-reference.
 * - The meta and time-delay paths check permission on BOTH the execution selector and the handler
 *   selector (EngineBlox._validateExecutionAndHandlerPermissions, _verifyMetaTxCommon), so a custom
 *   role also needs the matching action on the handler (requestAndApproveExecution /
 *   executeWithTimeLock). Those handler schemas are non-strict (enforceHandlerRelations=false).
 * - One grant may not hold a meta-sign and a meta-execute action for the same selector.
 */
import { keccak256, toFunctionSelector, toHex, type Hex } from 'viem';
import { EngineBlox, GUARD_CONTROLLER_FUNCTION_SELECTORS as GC, TxAction } from '@bloxchain/sdk';

export const REVOKE_SIGNATURE = 'revokeAgent(bytes,string)';
export const SET_POLICY_SIGNATURE = 'setPolicy(bytes,bool,uint256,string)';
export const REVOKE_SELECTOR: Hex = toFunctionSelector(REVOKE_SIGNATURE);
export const SET_POLICY_SELECTOR: Hex = toFunctionSelector(SET_POLICY_SIGNATURE);

/** Operation names registered with the guard; the operation type is keccak256(name). */
export const OP_REVOKE = 'BALLAST_REVOKE_AGENT';
export const OP_SET_POLICY = 'BALLAST_SET_POLICY';
export const opType = (name: string): Hex => keccak256(toHex(name));

/** Runtime role for the fleet agent key. Role hash = keccak256(bytes(roleName)) (EngineBlox.sol). */
export const FLEET_AGENT_ROLE_NAME = 'BALLAST_FLEET_AGENT';
export const FLEET_AGENT_ROLE: Hex = keccak256(toHex(FLEET_AGENT_ROLE_NAME));
export const FLEET_AGENT_MAX_WALLETS = 1n;

export const OWNER_ROLE: Hex = EngineBlox.OWNER_ROLE;
export const BROADCASTER_ROLE: Hex = EngineBlox.BROADCASTER_ROLE;

/** Bump when the matrix below changes; deploy.ts prints it and status.ts reports it. */
export const ROLE_SET_VERSION = 1;

export interface Registration {
  signature: string;
  selector: Hex;
  operationName: string;
  supportedActions: TxAction[];
}

/**
 * revokeAgent supports only the one-shot meta path: it is the "pre-approved rule".
 * setPolicy supports only request → (review) → approve/cancel; there is deliberately NO
 * SIGN_META_REQUEST_AND_APPROVE on it, so nobody — not even the owner — can raise a limit in one step.
 */
export const REGISTRATIONS: Registration[] = [
  {
    signature: REVOKE_SIGNATURE,
    selector: REVOKE_SELECTOR,
    operationName: OP_REVOKE,
    supportedActions: [TxAction.SIGN_META_REQUEST_AND_APPROVE, TxAction.EXECUTE_META_REQUEST_AND_APPROVE],
  },
  {
    signature: SET_POLICY_SIGNATURE,
    selector: SET_POLICY_SELECTOR,
    operationName: OP_SET_POLICY,
    supportedActions: [
      TxAction.EXECUTE_TIME_DELAY_REQUEST,
      TxAction.EXECUTE_TIME_DELAY_APPROVE,
      TxAction.EXECUTE_TIME_DELAY_CANCEL,
      TxAction.SIGN_META_APPROVE,
      TxAction.SIGN_META_CANCEL,
      TxAction.EXECUTE_META_APPROVE,
      TxAction.EXECUTE_META_CANCEL,
    ],
  },
];

export interface Grant {
  role: 'OWNER' | 'BROADCASTER' | 'FLEET_AGENT';
  roleHash: Hex;
  selector: Hex;
  actions: TxAction[];
  /** Omit for self-reference (runtime-registered selectors); built-ins are resolved from the schema. */
  handlerForSelectors?: Hex[];
  why: string;
}

export const GRANTS: Grant[] = [
  // ---- fleet agent: fire instantly; may only *request* a policy change ----
  {
    role: 'FLEET_AGENT', roleHash: FLEET_AGENT_ROLE, selector: REVOKE_SELECTOR,
    actions: [TxAction.SIGN_META_REQUEST_AND_APPROVE],
    why: 'fleet agent may sign a one-shot revoke (allowed instantly)',
  },
  {
    role: 'FLEET_AGENT', roleHash: FLEET_AGENT_ROLE, selector: GC.REQUEST_AND_APPROVE_EXECUTION_SELECTOR as Hex,
    actions: [TxAction.SIGN_META_REQUEST_AND_APPROVE],
    handlerForSelectors: [GC.REQUEST_AND_APPROVE_EXECUTION_SELECTOR as Hex],
    why: 'signer must also hold the action on the handler selector',
  },
  {
    role: 'FLEET_AGENT', roleHash: FLEET_AGENT_ROLE, selector: SET_POLICY_SELECTOR,
    actions: [TxAction.EXECUTE_TIME_DELAY_REQUEST],
    why: 'fleet agent may propose a policy change; it waits for review',
  },
  {
    role: 'FLEET_AGENT', roleHash: FLEET_AGENT_ROLE, selector: GC.EXECUTE_WITH_TIMELOCK_SELECTOR as Hex,
    actions: [TxAction.EXECUTE_TIME_DELAY_REQUEST],
    handlerForSelectors: [GC.EXECUTE_WITH_TIMELOCK_SELECTOR as Hex],
    why: 'requester must also hold the action on executeWithTimeLock',
  },
  // ---- broadcaster: submits signed meta-transactions, decides nothing ----
  {
    role: 'BROADCASTER', roleHash: BROADCASTER_ROLE, selector: REVOKE_SELECTOR,
    actions: [TxAction.EXECUTE_META_REQUEST_AND_APPROVE],
    why: 'broadcaster submits the agent-signed revoke',
  },
  {
    role: 'BROADCASTER', roleHash: BROADCASTER_ROLE, selector: SET_POLICY_SELECTOR,
    actions: [TxAction.EXECUTE_META_APPROVE, TxAction.EXECUTE_META_CANCEL],
    why: 'broadcaster submits the owner-signed approve/cancel',
  },
  // ---- human owner: the reviewer ----
  {
    role: 'OWNER', roleHash: OWNER_ROLE, selector: SET_POLICY_SELECTOR,
    actions: [
      TxAction.EXECUTE_TIME_DELAY_REQUEST,
      TxAction.EXECUTE_TIME_DELAY_APPROVE,
      TxAction.EXECUTE_TIME_DELAY_CANCEL,
      TxAction.SIGN_META_APPROVE,
      TxAction.SIGN_META_CANCEL,
    ],
    why: 'owner may propose, approve (now by signature, or directly after the timelock) and cancel',
  },
];

/** Inner-call gas for gate calls (three setText writes on a cold record). */
export const GATE_CALL_GAS = 400_000n;
