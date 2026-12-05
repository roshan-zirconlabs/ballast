import { afterEach, describe, expect, it, vi } from 'vitest';
import { sepolia } from 'viem/chains';
import { sepoliaTransport } from '../src/config.js';

const calls: { url: string; method: string }[] = [];
afterEach(() => { calls.length = 0; vi.unstubAllGlobals(); });

function stubFetch() {
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: { body: string }) => {
    const body = JSON.parse(init.body);
    calls.push({ url: String(url).replace(/\/$/, ''), method: body.method });
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: '0x1' }), { headers: { 'content-type': 'application/json' } });
  }));
}

describe('sepoliaTransport', () => {
  it('sends raw transactions through SEPOLIA_SEND_RPC_URL and everything else through the read RPC', async () => {
    stubFetch();
    const t = sepoliaTransport('https://read.example', 'https://send.example')({ chain: sepolia, retryCount: 0 });
    await t.request({ method: 'eth_call', params: [{}, 'latest'] } as never);
    await t.request({ method: 'eth_sendRawTransaction', params: ['0x00'] } as never);
    expect(calls).toEqual([
      { url: 'https://read.example', method: 'eth_call' },
      { url: 'https://send.example', method: 'eth_sendRawTransaction' },
    ]);
  });

  it('uses one RPC for everything when no send RPC is set', async () => {
    stubFetch();
    const t = sepoliaTransport('https://read.example')({ chain: sepolia, retryCount: 0 });
    await t.request({ method: 'eth_sendRawTransaction', params: ['0x00'] } as never);
    expect(calls).toEqual([{ url: 'https://read.example', method: 'eth_sendRawTransaction' }]);
  });
});
