import { NextResponse } from 'next/server';
import { VERIFIED_PROOFS } from '@/lib/links';
import { snapshot } from '@/lib/snapshot';

export const dynamic = 'force-dynamic';

/** Machine-readable agent capability & identity discovery (UCP / ENSIP-26 / HCS-14). */
export async function GET() {
  const view = await snapshot();
  return NextResponse.json({
    protocol: 'ucp',
    version: '1.0',
    app: 'ballast',
    mode: view.mode,
    network: { hedera: 'testnet', ethereum: 'sepolia' },
    capabilities: ['treasury.invoice.read', 'treasury.plan.veto', 'hedera.schedule.swap', 'hcs.audit', 'ensv2.policy'],
    auditTopic: VERIFIED_PROOFS.hedera.topic.label,
    governance: {
      protocol: 'bloxchain',
      account: '0x3984D5EA05883df7b1C0Dd3DD290632F5072152B',
      gate: '0xa7d62828e26d23d32940959e243877B4a3901cD8',
    },
    agents: view.crew.map((c) => ({
      role: c.role,
      ens: c.ens,
      uaid: c.uaid ?? null,
      status: c.status,
      policy: c.policy,
    })),
  });
}
