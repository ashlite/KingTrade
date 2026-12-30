import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getOhlcv } from '#lib/server/ohlcv.ts';
import type { Timeframe } from '#lib/types.ts';

const TIMEFRAMES: Timeframe[] = ['1m', '5m', '15m', '1h', '4h', '1d'];

export const GET: RequestHandler = async ({ url, fetch }) => {
	const mint = (url.searchParams.get('mint') ?? '').trim();
	if (!mint) {
		return json({ error: 'The mint parameter is required.', code: 'MINT_REQUIRED' }, { status: 400 });
	}
	const rawTf = (url.searchParams.get('tf') ?? '15m') as Timeframe;
	const timeframe: Timeframe = TIMEFRAMES.includes(rawTf) ? rawTf : '15m';
	const forceRefresh = url.searchParams.get('refresh') === '1';
	const result = await getOhlcv(fetch, mint, timeframe, { forceRefresh });
	return json(result, { headers: { 'cache-control': 'no-store' } });
};
