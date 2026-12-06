import type { Metadata } from 'next';
import { SlidesDeck } from '@/components/SlidesDeck';

export const metadata: Metadata = {
  title: 'Ballast — Partner Prize Deck',
  description: 'Interactive presentation covering Hedera Smartest DeFi Agent, ENSv2 AI Integration, and Bloxchain Governance.',
};

export default function SlidesPage() {
  return <SlidesDeck />;
}
