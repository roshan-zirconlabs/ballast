import { snapshot } from '@/lib/snapshot';

export const dynamic = 'force-dynamic';

/** Polled by the client while a swap is scheduled / awaiting the human signature. */
export async function GET() {
  return Response.json(await snapshot(), { headers: { 'cache-control': 'no-store' } });
}
