import { createHash } from 'node:crypto';
import type { AgentRole } from '@ballast/core';

export const BALLAST_AGENT_ROLES: readonly AgentRole[] = ['reader', 'planner', 'challenger'] as const;

const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const ENTITY_ID_RE = /^0\.0\.\d+$/;

export interface Hcs14CanonicalInput {
  registry: string;
  name: string;
  version: string;
  protocol: string;
  nativeId: string;
  skills: readonly number[];
}

export interface Hcs14UaidOptions {
  uid?: string;
  domain?: string;
}

export interface BallastAgentIdentityInput {
  role: AgentRole;
  operatorId: string;
  network?: string;
  registry?: string;
  protocol?: string;
  version?: string;
  skills?: readonly number[];
  domain?: string;
}

export interface AgentIdentityRecord {
  role: AgentRole;
  uaid: string;
  canonicalInput: Hcs14CanonicalInput;
  canonicalJson: string;
}

export interface IdentityRegistrationMessage {
  type: 'identity';
  standard: 'hcs-14';
  role: AgentRole;
  uaid: string;
  nativeId: string;
  registry: string;
  protocol: string;
  version: string;
  topicId?: string;
}

/** Encodes raw bytes using the Bitcoin Base58 alphabet required by HCS-14. */
export function base58Encode(bytes: Uint8Array): string {
  if (bytes.length === 0) return '';
  let leadingZeros = 0;
  while (leadingZeros < bytes.length && bytes[leadingZeros] === 0) leadingZeros++;

  const digits = [0];
  for (let i = leadingZeros; i < bytes.length; i++) {
    let carry = bytes[i]!;
    for (let j = 0; j < digits.length; j++) {
      const val = digits[j]! * 256 + carry;
      digits[j] = val % 58;
      carry = Math.floor(val / 58);
    }
    while (carry > 0) {
      digits.push(carry % 58);
      carry = Math.floor(carry / 58);
    }
  }

  let out = '1'.repeat(leadingZeros);
  for (let i = digits.length - 1; i >= 0; i--) {
    out += BASE58_ALPHABET[digits[i]!]!;
  }
  return out;
}

function requireNonEmpty(value: string, field: string): string {
  const trimmed = value.trim();
  if (!trimmed) throw new Error(`HCS-14 ${field} must be non-empty`);
  return trimmed;
}

/**
 * Normalizes and serializes HCS-14 canonical agent metadata:
 * - trims all strings, lowercases `registry` and `protocol`
 * - validates `skills` (non-negative integers, excluding reserved 40-99) and sorts ascending
 * - serializes JSON with lexicographically sorted keys and no whitespace
 */
export function normalizeHcs14Input(input: Hcs14CanonicalInput): Hcs14CanonicalInput {
  const registry = requireNonEmpty(input.registry, 'registry').toLowerCase();
  const name = requireNonEmpty(input.name, 'name');
  const version = requireNonEmpty(input.version, 'version');
  const protocol = requireNonEmpty(input.protocol, 'protocol').toLowerCase();
  const nativeId = requireNonEmpty(input.nativeId, 'nativeId');

  const skills = input.skills.map((s) => {
    if (!Number.isInteger(s) || s < 0 || (s >= 40 && s <= 99)) {
      throw new Error(`HCS-14 invalid skill id: ${s} (must be 0-39 or >=100)`);
    }
    return s;
  });
  skills.sort((a, b) => a - b);

  return { registry, name, version, protocol, nativeId, skills };
}

export function canonicalizeHcs14Input(input: Hcs14CanonicalInput): string {
  const n = normalizeHcs14Input(input);
  // Keys in exact lexicographical order: name, nativeId, protocol, registry, skills, version
  return JSON.stringify({
    name: n.name,
    nativeId: n.nativeId,
    protocol: n.protocol,
    registry: n.registry,
    skills: n.skills,
    version: n.version,
  });
}

/**
 * Builds an HCS-14 `uaid:aid` identifier:
 * `uaid:aid:<base58(sha384(canonicalJson))>;uid=<uid>;registry=<registry>;proto=<proto>;nativeId=<nativeId>[;domain=<domain>]`
 */
export function createHcs14Aid(input: Hcs14CanonicalInput, opts: Hcs14UaidOptions = {}): string {
  const normalized = normalizeHcs14Input(input);
  const canonicalJson = canonicalizeHcs14Input(normalized);
  const digest = createHash('sha384').update(canonicalJson, 'utf8').digest();
  const hash = base58Encode(digest);

  const uid = opts.uid?.trim() || '0';
  const params = [
    `uid=${uid}`,
    `registry=${normalized.registry}`,
    `proto=${normalized.protocol}`,
    `nativeId=${normalized.nativeId}`,
  ];
  const domain = opts.domain?.trim();
  if (domain) params.push(`domain=${domain}`);

  return `uaid:aid:${hash};${params.join(';')}`;
}

/** Builds the HCS-14 `uaid:aid` identity record for a single Ballast agent role. */
export function buildAgentIdentity(input: BallastAgentIdentityInput): AgentIdentityRecord {
  const operatorId = input.operatorId.trim();
  if (!ENTITY_ID_RE.test(operatorId)) {
    throw new Error(`operatorId must be a 0.0.N entity id (got "${input.operatorId}")`);
  }
  const network = requireNonEmpty(input.network ?? 'hedera:testnet', 'network');
  const canonicalInput = normalizeHcs14Input({
    registry: input.registry ?? 'hol',
    name: `ballast-${input.role}`,
    version: input.version ?? '0.1.0',
    protocol: input.protocol ?? 'hcs-10',
    nativeId: `${network}:${operatorId}`,
    skills: input.skills ?? [],
  });
  const canonicalJson = canonicalizeHcs14Input(canonicalInput);
  const uaid = createHcs14Aid(canonicalInput, { uid: input.role, domain: input.domain });
  return { role: input.role, uaid, canonicalInput, canonicalJson };
}

/** Builds deterministic HCS-14 identities for all three Ballast agents (reader, planner, challenger). */
export function buildBallastIdentities(opts: {
  operatorId: string;
  network?: string;
  registry?: string;
  protocol?: string;
  version?: string;
  domain?: string;
}): AgentIdentityRecord[] {
  return BALLAST_AGENT_ROLES.map((role) =>
    buildAgentIdentity({
      role,
      operatorId: opts.operatorId,
      network: opts.network,
      registry: opts.registry,
      protocol: opts.protocol,
      version: opts.version,
      domain: opts.domain,
    }),
  );
}

/** Builds the HCS registration message body for an agent's HCS-14 identity (does not send it). */
export function buildIdentityRegistrationMessage(
  identity: AgentIdentityRecord,
  topicId?: string,
): IdentityRegistrationMessage {
  const msg: IdentityRegistrationMessage = {
    type: 'identity',
    standard: 'hcs-14',
    role: identity.role,
    uaid: identity.uaid,
    nativeId: identity.canonicalInput.nativeId,
    registry: identity.canonicalInput.registry,
    protocol: identity.canonicalInput.protocol,
    version: identity.canonicalInput.version,
  };
  if (topicId?.trim()) msg.topicId = topicId.trim();
  return msg;
}
