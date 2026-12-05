import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { AuditMessage } from '@ballast/core';
import { encodeAuditMessage, HCS_MAX_BYTES } from '../src/auditLog.js';
import {
  BALLAST_AGENT_ROLES,
  base58Encode,
  buildAgentIdentity,
  buildBallastIdentities,
  buildIdentityRegistrationMessage,
  canonicalizeHcs14Input,
  createHcs14Aid,
  parseHcs14Uaid,
  verifyHcs14Aid,
} from '../src/identity.js';

describe('HCS-14 identity', () => {
  it('canonicalizes input with trimmed strings, lowercased registry/protocol, sorted skills and keys', () => {
    const json = canonicalizeHcs14Input({
      registry: 'Google',
      name: 'Customer Bot ',
      version: '2.1.0',
      protocol: 'A2A',
      nativeId: 'salesforce-support-agent',
      skills: [19, 0, 17],
    });
    expect(json).toBe(
      '{"name":"Customer Bot","nativeId":"salesforce-support-agent","protocol":"a2a","registry":"google","skills":[0,17,19],"version":"2.1.0"}',
    );
  });

  it('rejects empty required fields and reserved skill IDs 40..99', () => {
    expect(() =>
      canonicalizeHcs14Input({
        registry: ' ',
        name: 'a',
        version: '1.0.0',
        protocol: 'hcs-10',
        nativeId: 'hedera:testnet:0.0.1',
        skills: [],
      }),
    ).toThrow(/registry/);

    expect(() =>
      canonicalizeHcs14Input({
        registry: 'hol',
        name: 'a',
        version: '1.0.0',
        protocol: 'hcs-10',
        nativeId: 'hedera:testnet:0.0.1',
        skills: [40],
      }),
    ).toThrow(/skill/);
  });

  it('computes SHA-384 + Base58 uaid:aid with exact parameter order and default uid=0', () => {
    const input = {
      registry: 'HOL',
      name: 'ballast-reader',
      version: '0.1.0',
      protocol: 'HCS-10',
      nativeId: 'hedera:testnet:0.0.11727646',
      skills: [],
    };
    const canonical = canonicalizeHcs14Input(input);
    const expectedHash = base58Encode(createHash('sha384').update(canonical, 'utf8').digest());

    expect(createHcs14Aid(input)).toBe(
      `uaid:aid:${expectedHash};uid=0;registry=hol;proto=hcs-10;nativeId=hedera:testnet:0.0.11727646`,
    );

    expect(createHcs14Aid(input, { uid: 'reader', domain: 'ballast.example' })).toBe(
      `uaid:aid:${expectedHash};uid=reader;registry=hol;proto=hcs-10;nativeId=hedera:testnet:0.0.11727646;domain=ballast.example`,
    );
  });

  it('produces deterministic, distinct UAIDs for all three Ballast agent roles', () => {
    const first = buildBallastIdentities({ operatorId: '0.0.11727646' });
    const second = buildBallastIdentities({ operatorId: '0.0.11727646' });

    expect(first).toEqual(second);
    expect(first.map((x) => x.role)).toEqual([...BALLAST_AGENT_ROLES]);

    const uaids = new Set(first.map((x) => x.uaid));
    expect(uaids.size).toBe(3);

    for (const item of first) {
      expect(item.uaid).toMatch(
        new RegExp(
          `^uaid:aid:[1-9A-HJ-NP-Za-km-z]+;uid=${item.role};registry=hol;proto=hcs-10;nativeId=hedera:testnet:0\\.0\\.11727646$`,
        ),
      );
    }

    const otherNetwork = buildAgentIdentity({
      role: 'reader',
      operatorId: '0.0.11727646',
      network: 'hedera:previewnet',
    });
    expect(otherNetwork.uaid).not.toBe(first[0]!.uaid);
  });

  it('builds a registration message that fits within the 1024-byte HCS envelope', () => {
    const [reader] = buildBallastIdentities({ operatorId: '0.0.11727646' });
    const msg = buildIdentityRegistrationMessage(reader!, '0.0.11727647');

    expect(msg).toEqual({
      type: 'identity',
      standard: 'hcs-14',
      role: 'reader',
      uaid: reader!.uaid,
      nativeId: 'hedera:testnet:0.0.11727646',
      registry: 'hol',
      protocol: 'hcs-10',
      version: '0.1.0',
      topicId: '0.0.11727647',
    });

    const encoded = encodeAuditMessage(msg as unknown as AuditMessage);
    expect(Buffer.byteLength(encoded, 'utf8')).toBeLessThanOrEqual(HCS_MAX_BYTES);
    expect(JSON.parse(encoded)).toMatchObject({ app: 'ballast', v: 1, type: 'identity', standard: 'hcs-14' });
  });

  it('deduplicates skills, rejects delimiters in UAID params, and verifies parsed UAIDs', () => {
    const dedup = canonicalizeHcs14Input({
      registry: 'hol', name: 'bot', version: '1.0.0', protocol: 'hcs-10', nativeId: 'hedera:testnet:0.0.1', skills: [5, 1, 5],
    });
    expect(dedup).toContain('"skills":[1,5]');
    expect(() => createHcs14Aid({
      registry: 'hol', name: 'bot', version: '1.0.0', protocol: 'hcs-10', nativeId: 'hedera:testnet:0.0.1', skills: [],
    }, { uid: 'a;evil=1' })).toThrow(/uid/);

    const [planner] = buildBallastIdentities({ operatorId: '0.0.11727646', domain: 'planner.ballast.eth' });
    const parsed = parseHcs14Uaid(planner!.uaid);
    expect(parsed).toMatchObject({ uid: 'reader', domain: 'planner.ballast.eth', registry: 'hol' });
    expect(verifyHcs14Aid(planner!.uaid, planner!.canonicalInput)).toBe(true);
    expect(verifyHcs14Aid(planner!.uaid, { ...planner!.canonicalInput, version: '9.9.9' })).toBe(false);
  });
});
