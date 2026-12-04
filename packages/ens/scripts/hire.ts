/** Reinstate an agent: `pnpm --filter @ballast/ens hire planner`. */
import { links, main, roleArg, setup } from './common.js';

main(async () => {
  const role = roleArg();
  const { registry } = setup({ needManager: true });
  const name = registry.ensName(role);
  console.log(`hiring ${name} …`);
  const hash = await registry.reinstate(role);
  console.log(`active: ${links.tx(hash)}`);
  const p = await registry.get(role);
  console.log(`read back: status=${p?.status ?? 'unreadable (fail closed)'}  ${links.ens(name)}`);
});
