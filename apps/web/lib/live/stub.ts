/**
 * Stand-in for lib/live/adapters.ts when the live packages are not present (or
 * BALLAST_MODE is not "live"). See next.config.ts for the alias.
 */
import type { LivePorts } from '../ports';

export const LIVE_AVAILABLE = false;

export async function createLivePorts(_env?: Record<string, string | undefined>): Promise<LivePorts> {
  throw new Error(
    'Live adapters are not built into this bundle. Merge packages/agents, packages/hedera and packages/ens, ' +
      'then build with BALLAST_MODE=live (see apps/web/README.md).',
  );
}
