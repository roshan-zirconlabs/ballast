/** Revoke an agent: `pnpm --filter @ballast/ens fire planner`. The executor refuses its plans from the next read on. */
import { links, main, roleArg, setup } from './common.js';

main(async () => {
  const role = roleArg();
  const { registry } = setup({ needManager: true });
  const name = registry.ensName(role);
  console.log(`firing ${name} …`);
  const hash = await registry.revoke(role);
  console.log(`revoked: ${links.tx(hash)}`);
  const p = await registry.get(role);
  console.log(`read back: status=${p?.status ?? 'unreadable (fail closed)'}  ${links.ens(name)}`);
});
