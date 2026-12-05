import { bytesToHex, hexToBytes, stringToBytes, type Hex } from 'viem';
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

/** Decode DNS wire-format (`0x07planner07ballast03eth00`) back to a dotted name. */
export function dnsDecode(hex: Hex): string {
  const b = hexToBytes(hex);
  const labels: string[] = [];
  let i = 0;
  while (i < b.length && b[i] !== 0) {
    const len = b[i]!;
    if (len > 63 || i + 1 + len > b.length) throw new Error(`invalid DNS wire encoding: ${hex}`);
    labels.push(new TextDecoder().decode(b.slice(i + 1, i + 1 + len)));
    i += len + 1;
  }
  return labels.join('.');
}

export function agentName(role: AgentRole, parent: string): string {
  return `${role}.${parent}`;
}
