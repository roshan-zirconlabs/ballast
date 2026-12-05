'use server';
/**
 * Server actions = the only mutation surface. Every input is validated here (server boundary);
 * the client never supplies amounts, ids of its own making, keys or prices.
 */
import { headers } from 'next/headers';
import type { AgentRole, SourceDoc } from '@ballast/core';
import * as engine from '@/lib/engine';
import { snapshot } from '@/lib/snapshot';
import type { DeskView } from '@/lib/view';

export type ActionResponse = { ok: true; view: DeskView } | { ok: false; error: string; view: DeskView };

const KINDS: SourceDoc['kind'][] = ['invoice', 'chat', 'email', 'confirmation'];
const ROLES: AgentRole[] = ['reader', 'challenger', 'planner'];
const OB_ID = /^[a-z0-9~._-]{1,80}$/i;

/**
 * Live mode writes to ENS (manager key) and Hedera (operator key) on the server. Until real auth
 * exists, only requests to localhost may mutate unless BALLAST_ALLOW_REMOTE_ACTIONS=1.
 */
async function guard(): Promise<string | null> {
  if (process.env.BALLAST_MODE !== 'live' || process.env.BALLAST_ALLOW_REMOTE_ACTIONS === '1') return null;
  const host = ((await headers()).get('host') ?? '').replace(/:\d+$/, '');
  return ['localhost', '127.0.0.1', '[::1]'].includes(host) ? null : 'Live actions are only allowed from localhost.';
}

async function respond(r: engine.ActionResult): Promise<ActionResponse> {
  const view = await snapshot();
  return r.ok ? { ok: true, view } : { ok: false, error: r.error, view };
}
const bad = async (error: string): Promise<ActionResponse> => ({ ok: false, error, view: await snapshot() });

export async function addDocAction(input: { kind: unknown; from: unknown; text: unknown }): Promise<ActionResponse> {
  const denied = await guard();
  if (denied) return bad(denied);
  const kind = KINDS.find((k) => k === input.kind);
  const from = typeof input.from === 'string' ? input.from.trim() : '';
  const text = typeof input.text === 'string' ? input.text.replace(/\r\n/g, '\n').trim() : '';
  if (!kind) return bad('Pick a document type.');
  if (!from || from.length > 120) return bad('Sender must be 1–120 characters.');
  if (text.length < 5 || text.length > 4000) return bad('Text must be 5–4,000 characters.');
  return respond(await engine.addDoc({ kind, from, text }));
}

export async function injectAuditAction(): Promise<ActionResponse> {
  const denied = await guard();
  if (denied) return bad(denied);
  return respond(await engine.injectAuditConfirmation());
}

export async function setAgentAction(role: unknown, hire: unknown): Promise<ActionResponse> {
  const denied = await guard();
  if (denied) return bad(denied);
  const r = ROLES.find((x) => x === role);
  if (!r || typeof hire !== 'boolean') return bad('Unknown agent.');
  return respond(await engine.setAgent(r, hire));
}

export async function demoSignAction(obligationId: unknown): Promise<ActionResponse> {
  const denied = await guard();
  if (denied) return bad(denied);
  if (typeof obligationId !== 'string' || !OB_ID.test(obligationId)) return bad('Bad obligation id.');
  return respond(await engine.demoSign(obligationId));
}

export async function prepareScheduleSignAction(
  obligationId: unknown,
): Promise<{ ok: true; txBase64: string; scheduleId: string } | { ok: false; error: string }> {
  const denied = await guard();
  if (denied) return { ok: false, error: denied };
  if (typeof obligationId !== 'string' || !OB_ID.test(obligationId)) return { ok: false, error: 'Bad obligation id.' };
  return engine.prepareScheduleSign(obligationId);
}

export async function demoTreasurySignAction(obligationId: unknown): Promise<ActionResponse> {
  if (process.env.BALLAST_DEMO_SIGNER !== '1') return bad('Demo treasury signer is disabled.');
  const denied = await guard();
  if (denied) return bad(denied);
  if (typeof obligationId !== 'string' || !OB_ID.test(obligationId)) return bad('Bad obligation id.');
  return respond(await engine.demoTreasurySign(obligationId));
}

export async function recordSignatureAction(obligationId: unknown, account: unknown, txId: unknown): Promise<ActionResponse> {
  const denied = await guard();
  if (denied) return bad(denied);
  if (typeof obligationId !== 'string' || !OB_ID.test(obligationId)) return bad('Bad obligation id.');
  if (typeof account !== 'string' || !/^0\.0\.\d{1,10}$/.test(account)) return bad('Bad account id.');
  const rawTx = typeof txId === 'string' ? txId.trim() : '';
  const dashMatch = rawTx.match(/^(0\.0\.\d{1,10})-(\d{1,12})-(\d{1,9})$/);
  const normalizedTx = dashMatch ? `${dashMatch[1]}@${dashMatch[2]}.${dashMatch[3]}` : rawTx;
  if (!/^0\.0\.\d{1,10}@\d{1,12}\.\d{1,9}$/.test(normalizedTx)) return bad('Bad transaction id.');
  return respond(await engine.recordSignature(obligationId, account, normalizedTx));
}

export async function confirmObligationAction(obligationId: unknown, answer: unknown): Promise<ActionResponse> {
  const denied = await guard();
  if (denied) return bad(denied);
  if (typeof obligationId !== 'string' || !OB_ID.test(obligationId)) return bad('Bad obligation id.');
  const note = typeof answer === 'string' ? answer.slice(0, 500) : '';
  return respond(await engine.confirmObligation(obligationId, note));
}

export async function refreshAction(): Promise<ActionResponse> {
  return respond(await engine.refreshMarket());
}

export async function faultAction(name: unknown, on: unknown): Promise<ActionResponse> {
  const denied = await guard();
  if (denied) return bad(denied);
  if ((name !== 'staleOracle' && name !== 'rpcError') || typeof on !== 'boolean') return bad('Unknown fault.');
  return respond(await engine.setFault(name, on));
}

export async function expireAction(obligationId: unknown): Promise<ActionResponse> {
  const denied = await guard();
  if (denied) return bad(denied);
  if (typeof obligationId !== 'string' || !OB_ID.test(obligationId)) return bad('Bad obligation id.');
  return respond(await engine.expireSchedule(obligationId));
}

export async function resetAction(): Promise<ActionResponse> {
  const denied = await guard();
  if (denied) return bad(denied);
  return respond(await engine.reset());
}
