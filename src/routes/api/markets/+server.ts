import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getSolanaMarkets } from '#lib/server/markets.ts';

export const GET: RequestHandler = async ({ fetch, url }) => {
	const forceRefresh = url.searchParams.get('refresh') === '1';
	const result = await getSolanaMarkets(fetch, { forceRefresh });
	return json(
		{
			timestamp: result.timestamp,
			fetchedAt: result.fetchedAt,
			source: result.source,
			cached: result.cached,
			stale: result.stale,
			tokens: result.tokens
		},
		{ headers: { 'cache-control': 'no-store' } }
	);
};
