import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import type { WhaleWallet } from '#lib/agent/types.ts';
import { getAuthContext } from '#lib/server/auth.ts';
import {
	WHALE_SCRAPER_INTERVAL_DAYS,
	WHALE_SCRAPER_WALLET_LIMIT,
	getWhaleWebhookConfig,
	scrapeTopWhales,
	syncHeliusWebhook
} from '#lib/server/whaleScraper.ts';

interface ScrapeBody {
	existingWhales?: Partial<WhaleWallet>[];
	webhookId?: string | null;
	limit?: number;
}

export const GET: RequestHandler = async ({ locals }) => {
	getAuthContext(locals);
	const webhook = getWhaleWebhookConfig();
	return json(
		{
			walletLimit: WHALE_SCRAPER_WALLET_LIMIT,
			intervalDays: WHALE_SCRAPER_INTERVAL_DAYS,
			webhook: {
				...webhook,
				path: '/api/webhooks/whale'
			}
		},
		{ headers: { 'cache-control': 'no-store' } }
	);
};

export const POST: RequestHandler = async ({ request, fetch, locals, url }) => {
	const auth = getAuthContext(locals);
	const body = (await request.json().catch(() => ({}))) as ScrapeBody;
	const existingWhales = Array.isArray(body.existingWhales)
		? body.existingWhales.slice(0, WHALE_SCRAPER_WALLET_LIMIT)
		: [];

	const scraped = await scrapeTopWhales(fetch, {
		existingWhales,
		limit: WHALE_SCRAPER_WALLET_LIMIT
	});

	const webhook = await syncHeliusWebhook(fetch, {
		uid: auth.uid,
		addresses: scraped.whales.map((wallet) => wallet.address),
		existingWebhookId: typeof body.webhookId === 'string' ? body.webhookId : null,
		requestOrigin: url.origin
	});

	return json(
		{
			whales: scraped.whales,
			source: scraped.source,
			updatedAt: scraped.updatedAt,
			positionsUpdated: scraped.positionsUpdated,
			webhook
		},
		{ headers: { 'cache-control': 'no-store' } }
	);
};
