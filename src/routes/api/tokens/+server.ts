import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { resolveTokens } from '#lib/server/tokenInfo.ts';

export const GET: RequestHandler = async ({ url, fetch }) => {
	const raw = url.searchParams.get('mints') ?? '';
	const mints = raw
		.split(',')
		.map((mint) => mint.trim())
		.filter(Boolean)
		.slice(0, 50);
	if (mints.length === 0) return json({ tokens: [] });
	const forceRefresh = url.searchParams.get('refresh') === '1';
	const tokens = await resolveTokens(fetch, mints, { forceRefresh });
	return json(
		{ tokens },
		{ headers: { 'cache-control': 'no-store' } }
	);
};
