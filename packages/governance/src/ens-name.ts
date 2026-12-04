import { bytesToHex, stringToBytes, type Hex } from 'viem';
import { normalize } from 'viem/ens';
import type { AgentRole } from '@ballast/core';

/**
 * DNS wire-format encoding (RFC 1035 §3.1) of a normalized ENS name, as ENSv2 setters expect
 * (`bytes name`). Same result as the ENS docs' `packetToBytes(normalize(name))`.
 */
export function dnsEncode(name: string): Hex {
  const norm = normalize(name);
  const out: number[] = [];
  for (const label of norm.split('.')) {
    const bytes = stringToBytes(label);
    if (bytes.length === 0 || bytes.length > 63) throw new Error(`invalid DNS label in ${name}`);
    out.push(bytes.length, ...bytes);
  }
  out.push(0);
  return bytesToHex(Uint8Array.from(out));
}

export function agentName(role: AgentRole, parent: string): string {
  return `${role}.${parent}`;
}
