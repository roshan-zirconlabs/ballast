import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { NextConfig } from 'next';

/**
 * Live adapters (@ballast/agents, @ballast/hedera, @ballast/ens) are built by other
 * sessions. They are imported in exactly one file, lib/live/adapters.ts, which is
 * aliased in only when BALLAST_MODE=live AND all three packages exist. Otherwise the
 * import resolves to lib/live/stub.ts, so the app builds and runs in mock mode
 * without them.
 */
const root = resolve(process.cwd(), '../..');
const livePkgs = ['agents', 'hedera', 'ens', 'governance'].map((p) => resolve(root, 'packages', p, 'package.json'));
const liveWanted = process.env.BALLAST_MODE === 'live';
const liveAvailable = livePkgs.every((p) => existsSync(p));
const liveAdapters = liveWanted && liveAvailable ? './lib/live/adapters.ts' : './lib/live/stub.ts';
if (liveWanted && !liveAvailable) {
  console.warn('[ballast] BALLAST_MODE=live but packages/{agents,hedera,ens} are missing: live adapters are stubbed.');
}

const config: NextConfig = {
  reactStrictMode: true,
  transpilePackages: ['@ballast/core', '@ballast/agents', '@ballast/hedera', '@ballast/ens', '@ballast/governance'],
  poweredByHeader: false,
  // lib/bench.ts reads the eval scoreboard from outside apps/web; ship it with the server bundle.
  outputFileTracingRoot: root,
  outputFileTracingIncludes: { '/*': ['../../packages/agents/eval/results.json'] },
  // Webpack (not Turbopack): @ballast/core imports its .ts files with .js extensions, which
  // needs resolve.extensionAlias. Scripts pass --webpack.
  webpack(cfg) {
    cfg.resolve.alias = { ...cfg.resolve.alias, '@ballast/live-adapters': resolve(process.cwd(), liveAdapters) };
    // @ballast/core imports its own .ts files with .js extensions (NodeNext style)
    cfg.resolve.extensionAlias = { '.js': ['.ts', '.tsx', '.js'] };
    return cfg;
  },
};

export default config;
