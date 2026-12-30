import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import type { PositionReview } from '#lib/agent/types.ts';
import { checkAiQuota, getAuthContext } from '#lib/server/auth.ts';
import { createManualReview } from '#lib/server/positionPlans.ts';
import { createQuotaController, markServerAutomation, saveTeamUser, loadTeamUser } from '#lib/server/teamService.ts';
import {
	createPipelineContext,
	effectiveAgentEnabled,
	generateCloseComments,
	runPendingReviews
} from '#lib/server/teamPipeline.ts';

const TRIGGERS: PositionReview['trigger'][] = ['take-profit', 'stop-loss', 'bad-news', 'manual-close'];

export const POST: RequestHandler = async ({ params, request, locals, fetch }) => {
	const auth = getAuthContext(locals);
	const body = (await request.json().catch(() => ({}))) as { trigger?: unknown; note?: unknown };
	const quotaCheck = checkAiQuota(auth);
	if (!quotaCheck.ok) {
		return json({ error: quotaCheck.error, code: quotaCheck.code }, { status: quotaCheck.status });
	}
	const now = Date.now();
	const loaded = await loadTeamUser(auth.uid, fetch, now, { allowEmpty: true });
	if (!loaded.exists) {
		return json({ error: 'The account state was not found.', code: 'STATE_NOT_FOUND' }, { status: 404 });
	}
	if (!loaded.agent.teamEnabled) {
		return json({ error: 'The AI Trading Team is switched off.', code: 'TEAM_DISABLED' }, { status: 409 });
	}
	const position = loaded.trading.positions.find((item) => item.id === params.id);
	if (!position) {
		return json({ error: 'The position was not found.', code: 'POSITION_NOT_FOUND' }, { status: 404 });
	}
	const quota = createQuotaController(auth);
	const deps = {
		now,
		fetchFn: fetch,
		tokens: loaded.tokens.tokens,
		prices: loaded.tokens.prices,
		solPrice: loaded.tokens.solPrice,
		hasQuota: quota.hasQuota,
		onUsage: quota.onUsage,
		timeBudgetMs: 25_000
	};

	if (position.status === 'closed') {
		const result = await generateCloseComments({
			state: loaded.agent,
			trading: loaded.trading,
			positionId: position.id,
			deps
		});
		if (result.ok) {
			markServerAutomation(result.state, {
				lastRunAt: now,
				lastAction: `close-comments:${position.symbol}`,
				lastError: null
			});
		}
		await saveTeamUser(
			auth.uid,
			{ agent: result.state, trading: result.trading, agentDirty: true, tradingDirty: result.ok },
			{ saveAgent: true, saveTrading: result.ok }
		);
		const updated = result.trading.positions.find((item) => item.id === position.id);
		const status = result.ok ? 200 : /quota|budget/i.test(result.error ?? '') ? 429 : 409;
		return json(
			{
				ok: result.ok,
				...(result.error ? { error: result.error, code: 'CLOSE_COMMENTS_FAILED' } : {}),
				comments: updated?.aiCloseReview ?? [],
				agentState: result.state,
				tradingState: result.trading
			},
			{ status, headers: { 'cache-control': 'no-store' } }
		);
	}

	const requestedTrigger = TRIGGERS.includes(body.trigger as PositionReview['trigger'])
		? (body.trigger as PositionReview['trigger'])
		: 'manual-close';
	if (requestedTrigger === 'bad-news' && !effectiveAgentEnabled(loaded.agent, 'researcher', now)) {
		// The Supervisor can still review the position, but warn about the unavailable Researcher.
	}
	const note = typeof body.note === 'string' && body.note.trim() ? body.note.trim().slice(0, 300) : undefined;
	const review = createManualReview(loaded.agent, position, requestedTrigger, now, note);
	const ctx = createPipelineContext({
		state: loaded.agent,
		trading: loaded.trading,
		deps: {
			...deps,
			onCheckpoint: async () => {
				await saveTeamUser(
					auth.uid,
					{ agent: loaded.agent, trading: loaded.trading, agentDirty: true, tradingDirty: false },
					{ saveAgent: true, saveTrading: false }
				);
			}
		},
		actions: [],
		errors: []
	});
	await runPendingReviews(ctx);
	const finalReview = loaded.agent.reviews.find((item) => item.id === review.id) ?? review;
	const decision = finalReview.decisionId
		? loaded.agent.decisions.find((item) => item.id === finalReview.decisionId)
		: undefined;
	markServerAutomation(loaded.agent, {
		lastRunAt: now,
		lastAction: `review:${requestedTrigger}:${position.symbol}`,
		lastError: ctx.stopReason ?? ctx.errors[0] ?? null
	});
	await saveTeamUser(
		auth.uid,
		{
			agent: loaded.agent,
			trading: ctx.trading,
			agentDirty: true,
			tradingDirty: ctx.trading !== loaded.trading
		},
		{ saveAgent: true, saveTrading: ctx.trading !== loaded.trading }
	);
	return json(
		{
			ok: !ctx.stopped && Boolean(finalReview.decisionId),
			...(ctx.stopped || !finalReview.decisionId
				? { error: ctx.stopReason ?? ctx.errors[0] ?? 'The team did not finish the review.', code: ctx.stopped ? 'AI_STOPPED' : 'REVIEW_PENDING' }
				: {}),
			review: finalReview,
			decision: decision ?? null,
			actions: ctx.actions,
			agentState: loaded.agent,
			tradingState: ctx.trading
		},
		{ headers: { 'cache-control': 'no-store' } }
	);
};
