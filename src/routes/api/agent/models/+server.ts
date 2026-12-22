import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getOpenRouterModels, hasOpenRouterKey } from '#lib/server/openrouter.ts';

export const GET: RequestHandler = async ({ fetch }) => {
	const result = await getOpenRouterModels(fetch);
	return json({
		configured: hasOpenRouterKey(),
		source: result.source,
		models: result.models
	});
};
