import { z } from 'zod';

const searchEndpoint = 'https://apis.roblox.com/toolbox-service/v2/assets:search';
const searchTimeoutMs = 10_000;

export const creatorStoreSearchSchema = z.object({
  query: z.string().trim().min(1).max(200),
  pageToken: z.string().min(1).max(1024).optional(),
});

const searchResponse = z.object({
  nextPageToken: z.string().nullish(),
  creatorStoreAssets: z
    .array(
      z.object({
        asset: z.object({
          id: z.number().positive().int().safe(),
          name: z.string(),
          revisionId: z.string().optional(),
          hasScripts: z.boolean().optional(),
        }),
        creator: z.object({ name: z.string(), verified: z.boolean().optional() }),
      })
    )
    .nullable(),
});

export async function searchCreatorStore({
  query,
  pageToken,
}: z.infer<typeof creatorStoreSearchSchema>) {
  const url = new URL(searchEndpoint);
  url.search = new URLSearchParams({
    searchCategoryType: 'Model',
    searchView: 'Core',
    sortCategory: 'Relevance',
    maxPriceCents: '0',
    maxPageSize: '15',
    query,
  }).toString();
  if (pageToken) url.searchParams.set('pageToken', pageToken);

  try {
    const response = await fetch(url, {
      redirect: 'error',
      signal: AbortSignal.timeout(searchTimeoutMs),
    });
    if (!response.ok)
      return { status: 'catalog_unavailable', httpStatus: response.status } as const;

    const data = searchResponse.parse(await response.json());
    const models = (data.creatorStoreAssets ?? []).map(({ asset, creator }) => ({
      assetId: String(asset.id),
      name: asset.name,
      revision: asset.revisionId,
      hasScripts: asset.hasScripts,
      creator: creator.name,
      verifiedCreator: creator.verified,
      url: `https://create.roblox.com/store/asset/${asset.id}`,
    }));
    return { status: 'ok', models, nextPageToken: data.nextPageToken ?? undefined } as const;
  } catch {
    return { status: 'catalog_unavailable' } as const;
  }
}
