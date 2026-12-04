import type { Metadata, Viewport } from 'next';
import { Manrope, Silkscreen, Unbounded } from 'next/font/google';
import './globals.css';

const unbounded = Unbounded({ subsets: ['latin'], weight: ['600', '800'], variable: '--font-unbounded', display: 'swap' });
const manrope = Manrope({ subsets: ['latin'], weight: ['500', '700'], variable: '--font-manrope', display: 'swap' });
const silkscreen = Silkscreen({ subsets: ['latin'], weight: ['400'], variable: '--font-silkscreen', display: 'swap' });

export const metadata: Metadata = {
  title: 'Ballast Treasury Desk',
  description: 'Knows what you owe, and when not to act. Every decision hashed to Hedera before any trade.',
  icons: { icon: '/icon.svg' },
};
export const viewport: Viewport = { width: 'device-width', initialScale: 1 };

// Applies a saved theme before paint (no flash). Values are only "light" | "dark".
const themeScript = `try{var t=localStorage.getItem('ballast-theme');if(t==='light'||t==='dark')document.documentElement.dataset.theme=t}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${unbounded.variable} ${manrope.variable} ${silkscreen.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
