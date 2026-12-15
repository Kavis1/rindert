import { Buffer } from 'node:buffer';
import { z } from 'zod';

const locationSchema = z.object({ location: z.string().url() });
const maxAssetBytes = 24 * 1024 * 1024;
const deliveryTimeoutMs = 15_000;

export class RobloxAssetError extends Error {
  constructor(readonly code: 'key_missing' | 'access_denied' | 'unavailable' | 'unsupported') {
    super(code);
  }
}

export function robloxContentId(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  return (
    /^(?:rbxassetid:\/\/)?([1-9]\d{0,19})$/.exec(value)?.[1] ??
    /^https?:\/\/(?:www\.)?roblox\.com\/asset\/?\?id=([1-9]\d{0,19})$/.exec(value)?.[1]
  );
}

export async function downloadRobloxAsset(
  key: string,
  id: string,
  version?: number
): Promise<Buffer> {
  const endpoint = new URL(`https://apis.roblox.com/asset-delivery-api/v1/assetId/${id}`);
  if (version !== undefined) endpoint.pathname += `/version/${version}`;
  const signal = AbortSignal.timeout(deliveryTimeoutMs);
  const delivery = await fetch(endpoint, {
    headers: { 'x-api-key': key },
    redirect: 'error',
    signal,
  });
  if (delivery.status === 401 || delivery.status === 403)
    throw new RobloxAssetError('access_denied');
  if (!delivery.ok) throw new RobloxAssetError('unavailable');

  const { location } = locationSchema.parse(await delivery.json());
  const cdn = new URL(location);
  if (
    cdn.protocol !== 'https:' ||
    !['contentdelivery.roblox.com', 'assetdelivery.roblox.com', 'fts.rbxcdn.com'].includes(
      cdn.hostname
    )
  ) {
    throw new RobloxAssetError('unavailable');
  }

  const response = await fetch(cdn, { redirect: 'error', signal });
  if (!response.ok || !response.body) throw new RobloxAssetError('unavailable');
  const chunks: Uint8Array[] = [];
  let length = 0;
  const reader = response.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > maxAssetBytes) throw new RobloxAssetError('unsupported');
      chunks.push(value);
    }
    return Buffer.concat(chunks, length);
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}
