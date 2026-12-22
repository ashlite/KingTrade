import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getOpenRouterModels, hasOpenRouterKey } from '#lib/server/openrouter.ts';

export const GET: RequestHandler = async ({ fetch, url }) => {
	const forceRefresh = url.searchParams.get('refresh') === '1';
	const result = await getOpenRouterModels(fetch, { forceRefresh });
	return json(
		{
			configured: hasOpenRouterKey(),
			source: result.source,
			fetchedAt: result.fetchedAt,
			cached: result.cached,
			stale: result.stale,
			models: result.models
		},
		{ headers: { 'cache-control': 'no-store' } }
	);
};
