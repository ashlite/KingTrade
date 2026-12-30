import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import type { WhaleSignal } from '#lib/agent/types.ts';
import { getAuthContext } from '#lib/server/auth.ts';
import { getFirestoreDocument, updateFirestoreDocument } from '#lib/server/firebase.ts';
import { getWhaleWebhookConfig } from '#lib/server/whaleScraper.ts';

interface WhaleInboxDoc {
	signals?: WhaleSignal[];
	updatedAt?: number;
}

function inboxDocPath(uid: string): string {
	return `users/${encodeURIComponent(uid)}/agentInbox/whaleWebhook`;
}

export const GET: RequestHandler = async ({ locals }) => {
	const auth = getAuthContext(locals);
	let signals: WhaleSignal[] = [];
	let updatedAt: number | null = null;
	try {
		const doc = await getFirestoreDocument<WhaleInboxDoc>(inboxDocPath(auth.uid));
		if (doc && Array.isArray(doc.data.signals)) {
			signals = doc.data.signals;
			updatedAt = Number(doc.data.updatedAt) || null;
		}
	} catch (error) {
		console.error('[whale-inbox] failed to read the inbox:', error);
		return json(
			{ error: 'Failed to read the whale webhook signal queue.', code: 'WHALE_INBOX_ERROR' },
			{ status: 503 }
		);
	}
	return json(
		{
			signals,
			updatedAt,
			webhook: getWhaleWebhookConfig()
		},
		{ headers: { 'cache-control': 'no-store' } }
	);
};

export const POST: RequestHandler = async ({ request, locals }) => {
	const auth = getAuthContext(locals);
	const body = (await request.json().catch(() => ({}))) as { ackIds?: unknown };
	const ackIds = new Set(
		(Array.isArray(body.ackIds) ? body.ackIds : [])
			.filter((id): id is string => typeof id === 'string' && id.length > 0)
			.slice(0, 200)
	);
	if (ackIds.size === 0) return json({ ok: true, remaining: 0 });

	try {
		const path = inboxDocPath(auth.uid);
		const doc = await getFirestoreDocument<WhaleInboxDoc>(path);
		const current = Array.isArray(doc?.data.signals) ? doc.data.signals : [];
		const remaining = current.filter((signal) => !ackIds.has(signal.id));
		if (remaining.length !== current.length) {
			await updateFirestoreDocument(path, { signals: remaining, updatedAt: Date.now() }, [
				'signals',
				'updatedAt'
			]);
		}
		return json({ ok: true, remaining: remaining.length });
	} catch (error) {
		console.error('[whale-inbox] failed to acknowledge signals:', error);
		return json(
			{ error: 'Failed to acknowledge the whale webhook signals.', code: 'WHALE_INBOX_ERROR' },
			{ status: 503 }
		);
	}
};
