import 'server-only';
import { createMockPorts, getMode, type Ports } from './ports';

/**
 * Picks adapters by BALLAST_MODE (mock | live). Live adapters come from the
 * "@ballast/live-adapters" alias (next.config.ts): the real file when the packages are
 * merged and BALLAST_MODE=live, otherwise a stub that throws a clear error.
 */
export async function createPorts(): Promise<Ports> {
  if (getMode() === 'mock') return createMockPorts();
  const live = await import('@ballast/live-adapters');
  const ports = await live.createLivePorts();
  return { ...ports, mode: 'live', demo: null };
}
