import { Bench } from '@/components/Bench';
import { Desk } from '@/components/Desk';
import { snapshot } from '@/lib/snapshot';

export const dynamic = 'force-dynamic';

export default async function Page() {
  const view = await snapshot();
  return (
    <>
      <Desk initial={view} />
      <Bench bench={view.bench} mode={view.mode} />
      <footer className="band">
        <div className="wrap row">
          <span>Every decision is hashed to HCS before any trade. No trade runs without your key.</span>
          <span>{view.mode === 'mock' ? 'Mock mode · demo data, nothing on chain' : 'Live · Hedera testnet + ENS Sepolia'}</span>
        </div>
      </footer>
    </>
  );
}
