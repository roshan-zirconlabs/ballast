/** Print every agent policy as the executor sees it (fresh ENS read, no cache). Needs no private key. */
import { ROLES } from '../src/index.js';
import { links, main, setup } from './common.js';

main(async () => {
  const { registry, env } = setup({ needManager: false });
  console.log(`parent: ${registry.parentName}  ${links.ens(registry.parentName)}`);
  for (const role of ROLES) {
    const a = await registry.resolve(role, { fresh: true });
    const name = registry.ensName(role);
    if (!a) {
      console.log(`\n${name}: REFUSE (no valid policy: ${registry.lastError.get(role) ?? 'unknown'})`);
      console.log(`  ens:   ${links.ens(name)}`);
      continue;
    }
    console.log(`\n${name}: ${a.policy.status.toUpperCase()}`);
    console.log(`  role:          ${a.policy.role}`);
    console.log(`  maxUsdPerPlan: ${a.policy.maxUsdPerPlan}`);
    console.log(`  updatedAt:     ${a.policy.updatedAt}`);
    console.log(`  signer (addr): ${a.address}  ${links.address(a.address)}`);
    console.log(`  ens:           ${links.ens(name)}`);
  }
  if (env.managerKey) {
    const { privateKeyToAccount } = await import('viem/accounts');
    const m = privateKeyToAccount(env.managerKey).address;
    console.log(`\nmanager: ${m}  ${links.address(m)}`);
  }
});
