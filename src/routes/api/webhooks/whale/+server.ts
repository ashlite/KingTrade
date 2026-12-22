import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import type { AutomationConfig, WhaleSignal, WhaleWallet } from '#lib/agent/types.ts';
import { getFirestoreDocument, updateFirestoreDocument } from '#lib/server/firebase.ts';
import { getSolanaMarkets } from '#lib/server/markets.ts';
import { getUserState } from '#lib/server/state.ts';
import { parseWhaleWebhookPayload } from '#lib/server/whaleScraper.ts';

interface WhaleInboxDoc {
	signals?: WhaleSignal[];
	updatedAt?: number;
}

interface AgentStateShape {
	whales?: WhaleWallet[];
	automation?: Partial<AutomationConfig>;
}

function inboxDocPath(uid: string): string {
	return `users/${encodeURIComponent(uid)}/agentInbox/whaleWebhook`;
}

function secretsMatch(expected: string, provided: string): boolean {
	if (!expected || !provided) return false;
	let diff = expected.length ^ provided.length;
	const maxLen = Math.max(expected.length, provided.length);
	for (let i = 0; i < maxLen; i++) {
		diff |= (expected.charCodeAt(i % expected.length) || 0) ^ (provided.charCodeAt(i % provided.length) || 0);
	}
	return diff === 0;
}

/**
 * Endpoint webhook publik untuk notifikasi trading wallet dari Helius (enhanced transactions)
 * atau format ringkas kustom. Diverifikasi memakai secret query `secret` / header `x-webhook-secret`.
 */
export const POST: RequestHandler = async ({ request, fetch, url }) => {
	const expectedSecret = process.env.WHALE_WEBHOOK_SECRET?.trim() ?? '';
	if (!expectedSecret) {
		return json(
			{
				error: 'Webhook whale belum dikonfigurasi di server (isi WHALE_WEBHOOK_SECRET).',
				code: 'WHALE_WEBHOOK_NOT_CONFIGURED'
			},
			{ status: 503 }
		);
	}

	const providedSecret =
		url.searchParams.get('secret') ?? request.headers.get('x-webhook-secret') ?? '';
	if (!secretsMatch(expectedSecret, providedSecret)) {
		return json({ error: 'Secret webhook tidak valid.', code: 'WHALE_WEBHOOK_UNAUTHORIZED' }, { status: 401 });
	}

	const uid = (url.searchParams.get('uid') ?? '').trim();
	if (!uid) {
		return json({ error: 'Parameter uid wajib diisi.', code: 'WHALE_WEBHOOK_INVALID_UID' }, { status: 400 });
	}

	const payload = await request.json().catch(() => null);
	if (payload === null) {
		return json({ error: 'Body JSON webhook tidak valid.' }, { status: 400 });
	}

	try {
		const state = await getUserState(uid, 'agent');
		const agentState = (state.data ?? {}) as AgentStateShape;
		const whales = Array.isArray(agentState.whales) ? agentState.whales : [];
		const minWhaleTxUsd = Number(agentState.automation?.minWhaleTxUsd) || 5000;
		if (whales.length === 0) {
			return json({ ok: true, accepted: 0, queued: 0, detail: 'Watchlist whale kosong.' });
		}

		const markets = await getSolanaMarkets(fetch, {});
		const signals = parseWhaleWebhookPayload(payload, {
			whales,
			tokens: markets.tokens,
			minWhaleTxUsd
		}).slice(0, 20);

		if (signals.length === 0) {
			return json({ ok: true, accepted: 0, queued: 0 });
		}

		const path = inboxDocPath(uid);
		const existingDoc = await getFirestoreDocument<WhaleInboxDoc>(path);
		const existing = Array.isArray(existingDoc?.data.signals) ? existingDoc.data.signals : [];
		const knownIds = new Set(existing.map((signal) => signal.id));
		const fresh = signals.filter((signal) => !knownIds.has(signal.id));
		if (fresh.length === 0) {
			return json({ ok: true, accepted: signals.length, queued: 0 });
		}

		const merged = [...fresh, ...existing].slice(0, 50);
		await updateFirestoreDocument(path, { signals: merged, updatedAt: Date.now() }, [
			'signals',
			'updatedAt'
		]);

		return json({ ok: true, accepted: signals.length, queued: fresh.length });
	} catch (error) {
		console.error('[whale-webhook] gagal memproses transaksi:', error);
		return json(
			{ error: 'Gagal menyimpan sinyal webhook whale.', code: 'WHALE_WEBHOOK_ERROR' },
			{ status: 503 }
		);
	}
};
