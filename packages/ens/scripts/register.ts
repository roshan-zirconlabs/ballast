/**
 * Publish reader/challenger/planner as subnames of ENS_PARENT_NAME on Sepolia.
 *
 * Uses FleetManager (UserRegistry + one PermissionedResolver per agent) so a key
 * delegated to one agent cannot edit the others. Policy records stay manager-only.
 *
 *   pnpm --filter @ballast/ens register
 *   pnpm --filter @ballast/ens register -- --dry-run
 *
 * Agent signing keys are created once into a gitignored file. Only addresses are printed.
 * Missing configuration is reported by env var name, never by value.
 */
import { demoPolicies, type AgentRole } from '@ballast/core';
import { formatEther } from 'viem';
import { getBalance } from 'viem/actions';
import { agentEndpointKey, agentRecords, KEYS, ROLES } from '../src/index.js';
import { agentAddress, agentKeys, links, main, setup } from './common.js';

const DESCRIPTIONS: Record<AgentRole, string> = {
  reader: 'Ballast reader agent: extracts obligations from invoices and messages, with verbatim evidence. Cannot spend.',
  challenger: 'Ballast challenger agent: argues against every plan and can only make an outcome more cautious. Cannot spend.',
  planner: 'Ballast planner agent: proposes HBAR to USDC conversions for open obligations, capped by ballast.maxUsdPerPlan.',
};

const DELEGATE_KEYS = [
  KEYS.description,
  KEYS.url,
  KEYS.agentContext,
  agentEndpointKey('mcp'),
  agentEndpointKey('a2a'),
  agentEndpointKey('web'),
];

main(async () => {
  const dryRun = process.argv.includes('--dry-run');
  const { registry, client, wallet, fleet } = setup({ needManager: true });
  if (!fleet || !wallet) throw new Error('missing env: ENS_MANAGER_PRIVATE_KEY');
  const manager = wallet.account.address;
  console.log(`manager: ${manager}  ${links.address(manager)}`);
  console.log(`parent:  ${registry.parentName}  ${links.ens(registry.parentName)}`);

  const bal = await getBalance(client, { address: manager });
  console.log(`balance: ${formatEther(bal)} SepoliaETH`);
  if (bal === 0n) throw new Error('manager has no Sepolia ETH: fund it from a Sepolia faucet');

  const sub = await fleet.subregistry();
  console.log(sub ? `subregistry: ${sub}  ${links.address(sub)}` : 'subregistry: none yet (register will deploy a UserRegistry)');

  const keys = agentKeys({ create: !dryRun });
  const url = process.env.BALLAST_URL?.trim() || undefined;
  const now = new Date().toISOString();

  for (const role of ROLES) {
    const seed = demoPolicies.find((p) => p.role === role);
    if (!seed) throw new Error(`no demo policy for ${role}`);
    const key = keys[role];
    const ens = registry.ensName(role);
    if (!key) throw new Error(`missing env: BALLAST_AGENT_${role.toUpperCase()}_KEY`);
    const address = agentAddress(key);
    const policy = { ens, role, status: 'active' as const, maxUsdPerPlan: seed.maxUsdPerPlan, updatedAt: now };
    console.log(`\n${ens}  signer ${address}  cap $${policy.maxUsdPerPlan}`);
    if (dryRun) {
      console.log('  dry run: nothing sent');
      continue;
    }
    const result = await fleet.spawn({
      label: role,
      records: agentRecords({
        policy,
        address,
        description: DESCRIPTIONS[role],
        url,
        agentContext: `Ballast treasury agent, role=${role}. Policy in text records ballast.status / ballast.maxUsdPerPlan; only plans signed by this name's addr are accepted, and only while ballast.status=active.`,
      }, manager),
      agent: address,
      delegateKeys: DELEGATE_KEYS,
    });
    for (const tx of result.txs) console.log(`  ${tx.label}: ${links.tx(tx.hash)}`);
    console.log(`  ens: ${links.ens(ens)}`);
    console.log(`  resolver: ${result.resolver}  ${links.address(result.resolver)}`);
  }
  if (!dryRun) console.log('\nverify with: pnpm --filter @ballast/ens show');
});
