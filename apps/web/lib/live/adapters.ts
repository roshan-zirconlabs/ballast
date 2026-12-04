/**
 * THE ONLY FILE that imports the live packages. Excluded from tsconfig and aliased in by
 * next.config.ts only when BALLAST_MODE=live and packages/{agents,hedera,ens} exist.
 *
 * Expected exports (contract proposed to the other sessions — adjust names at integration):
 *   @ballast/agents  createAgents(opts?)        → { reader: Reader; planner: Planner; challenger: Challenger }
 *   @ballast/hedera  createHedera(opts?)        → { priceFeed: PriceFeed; auditLog: AuditLog; scheduler: SwapScheduler;
 *                                                   topicId: string; treasuryId: string }
 *   @ballast/ens     createPolicyRegistry(opts?) → PolicyRegistry
 * All three read their own secrets from process.env on the server. Nothing here reaches the browser.
 */
// @ts-nocheck — the packages do not exist on the web branch
import { createAgents } from '@ballast/agents';
import { createHedera } from '@ballast/hedera';
import { createPolicyRegistry } from '@ballast/ens';
import type { LivePorts } from '../ports';

export const LIVE_AVAILABLE = true;

export async function createLivePorts(): Promise<LivePorts> {
  const agents = await createAgents();
  const hedera = await createHedera();
  const policies = await createPolicyRegistry();
  return {
    reader: agents.reader,
    planner: agents.planner,
    challenger: agents.challenger,
    priceFeed: hedera.priceFeed,
    auditLog: hedera.auditLog,
    scheduler: hedera.scheduler,
    policies,
    topicId: hedera.topicId ?? process.env.HEDERA_AUDIT_TOPIC_ID ?? null,
    treasuryId: hedera.treasuryId ?? process.env.HEDERA_TREASURY_ID ?? null,
  };
}
