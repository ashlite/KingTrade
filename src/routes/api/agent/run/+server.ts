import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import type { AgentId, FilterLogEntry } from '#lib/agent/types.ts';
import { lossStreak } from '#lib/trading/engine.ts';
import { checkAiQuota, getAuthContext } from '#lib/server/auth.ts';
import { discoverNewTokens } from '#lib/server/newTokens.ts';
import { resolveTokens } from '#lib/server/tokenInfo.ts';
import { markServerAutomation, createQuotaController, loadTeamUser, resolveTokenForAction, saveTeamUser } from '#lib/server/teamService.ts';
import {
	addProposalsFromCandidates,
	candidateFromToken,
	createPipelineContext,
	effectiveAgentEnabled,
	processPendingProposals,
	queueProposal,
	runMarketCheck
} from '#lib/server/teamPipeline.ts';
import { hasOpenRouterKey } from '#lib/server/openrouter.ts';

const RUNNABLE_AGENTS: AgentId[] = ['supervisor', 'hunter', 'researcher', 'analyst', 'advocate'];

export const POST: RequestHandler = async ({ request, locals, fetch }) => {
	const auth = getAuthContext(locals);
	const body = (await request.json().catch(() => ({}))) as { agent?: unknown; symbol?: unknown };
	const agentId = String(body.agent ?? '') as AgentId;
	if (!RUNNABLE_AGENTS.includes(agentId)) {
		return json(
			{
				error: agentId === 'coach'
					? 'The Coach runs only through Run introspection on the Playbook tab.'
					: 'Choose a valid agent (supervisor, hunter, researcher, analyst or advocate).',
				code: 'INVALID_AGENT'
			},
			{ status: 400 }
		);
	}
	const quotaCheck = checkAiQuota(auth);
	if (!quotaCheck.ok) {
		return json({ error: quotaCheck.error, code: quotaCheck.code }, { status: quotaCheck.status });
	}

	const now = Date.now();
	const loaded = await loadTeamUser(auth.uid, fetch, now, { allowEmpty: true });
	if (!loaded.exists) {
		return json({ error: 'The account state has not been created yet.', code: 'STATE_NOT_FOUND' }, { status: 404 });
	}
	if (!loaded.agent.teamEnabled) {
		return json(
			{ error: 'Switch the AI Trading Team on before running an agent.', code: 'TEAM_DISABLED' },
			{ status: 409 }
		);
	}
	const quota = createQuotaController(auth);
	const tokenParam = typeof body.symbol === 'string' ? body.symbol.trim() : '';
	let trading = loaded.trading;
	let tradingChanged = loaded.tradingDirty;

	const ctx = createPipelineContext({
		state: loaded.agent,
		trading: loaded.trading,
		deps: {
			now,
			fetchFn: fetch,
			tokens: loaded.tokens.tokens,
			prices: loaded.tokens.prices,
			solPrice: loaded.tokens.solPrice,
			hasQuota: quota.hasQuota,
			onUsage: quota.onUsage,
			timeBudgetMs: 25_000,
			onCheckpoint: async () => {
				await saveTeamUser(auth.uid, { agent: loaded.agent, trading, agentDirty: true, tradingDirty: tradingChanged }, {
					saveAgent: true,
					saveTrading: false
				});
				if (ctx.trading !== trading) {
					trading = ctx.trading;
					tradingChanged = true;
					await saveTeamUser(auth.uid, { agent: loaded.agent, trading, agentDirty: false, tradingDirty: true }, {
						saveAgent: false,
						saveTrading: true
					});
					tradingChanged = false;
				}
			}
		}
	});
	ctx.actions = [];
	ctx.errors = [];
	const state = ctx.state;

	const requireEnabled = (id: AgentId): Response | null => {
		if (effectiveAgentEnabled(state, id, now)) return null;
		const override = state.overrides[id];
		const reason = override?.paused && (override.until === null || override.until > now)
			? `The Supervisor paused ${id}: ${override.reason}`
			: `The ${id} agent is switched off.`;
		return json({ error: reason, code: 'AGENT_DISABLED' }, { status: 409 });
	};

	if (agentId === 'hunter') {
		const blocked = requireEnabled('hunter');
		if (blocked) return blocked;
		if (state.market.regime === 'risk-off') {
			return json(
				{ error: 'The market regime is risk-off: no new tokens are opened. Run the Supervisor market check first or wait for the regime to change.', code: 'REGIME_RISK_OFF' },
				{ status: 409 }
			);
		}
		const discovered = await discoverNewTokens({
			fetchFn: fetch,
			tokens: ctx.deps.tokens,
			now,
			thresholds: state.hunterThresholds,
			hunterUseWhaleSignals: state.hunterUseWhaleSignals,
			whaleSignals: state.hunterUseWhaleSignals ? state.whaleSignals : [],
			whales: state.hunterUseWhaleSignals ? state.whales : []
		});
		for (const sourceError of discovered.errors) {
			ctx.errors.push(`hunter source ${sourceError.source}: ${sourceError.error}`);
		}
		for (const rejected of discovered.rejected) {
			const entry: FilterLogEntry = {
				id: `flt-${now}-${Math.random().toString(36).slice(2, 6)}`,
				mint: rejected.candidate.mint,
				symbol: rejected.candidate.symbol,
				source: rejected.candidate.source,
				reasons: rejected.reasons,
				createdAt: now
			};
			state.filterLog = [entry, ...state.filterLog].slice(0, 80);
			ctx.actions.push(`filter-rejected:${rejected.candidate.symbol}`);
		}
		addProposalsFromCandidates(ctx, discovered.survivors);
		state.lastHunterScanAt = now;
		ctx.actions.push(`hunter-scan:${discovered.survivors.length}/${discovered.candidates.length}`);
		if (!ctx.stopped) await processPendingProposals(ctx);
	} else if (agentId === 'supervisor') {
		await runMarketCheck(ctx);
		if (!ctx.stopped) await processPendingProposals(ctx);
	} else {
		const blocked = requireEnabled(agentId);
		if (blocked) return blocked;
		if (agentId === 'researcher' || agentId === 'analyst') {
			if (tokenParam) {
				const token = await resolveTokenForAction(loaded.tokens, fetch, tokenParam);
				if (!token) {
					return json({ error: 'No token matches that symbol or mint.', code: 'TOKEN_NOT_FOUND' }, { status: 404 });
				}
				const origin = agentId === 'researcher' ? 'researcher' : 'analyst';
				if (agentId === 'researcher' && !effectiveAgentEnabled(state, 'analyst', now)) {
					return json(
						{ error: 'The Analyst is off: an established-token proposal needs the Analyst for a technical setup.', code: 'ANALYST_OFF' },
						{ status: 409 }
					);
				}
				const proposal = queueProposal(ctx, candidateFromToken(token, 'jupiter'), origin);
				if (proposal) ctx.actions.push(`proposal:${origin}:${proposal.symbol}`);
				else ctx.errors.push(`${token.symbol} already has an active proposal or is within the 60-minute cooldown.`);
			} else if (agentId === 'researcher') {
				if (!effectiveAgentEnabled(state, 'analyst', now)) {
					return json(
						{ error: 'The Analyst is off: established-token proposals need a technical setup.', code: 'ANALYST_OFF' },
						{ status: 409 }
					);
				}
				try {
					const context = await ctx.services.getMarketContext();
					let picked = 0;
					for (const item of context.trending.slice(0, 6)) {
						if (picked >= 2) break;
						let token = loaded.tokens.tokenMap.get(item.mint);
						if (!token) {
							const resolved = await resolveTokens(fetch, [item.mint]);
							token = resolved[0];
							if (token) {
								loaded.tokens.tokenMap.set(token.mint, token);
								loaded.tokens.tokens.push(token);
							}
						}
						if (!token) continue;
						const proposal = queueProposal(ctx, candidateFromToken(token, 'jupiter'), 'researcher');
						if (proposal) picked += 1;
					}
					state.lastResearcherTrendAt = now;
					ctx.actions.push(`researcher-trend-scan:${picked}`);
				} catch (error) {
					ctx.errors.push(`researcher trend: ${error instanceof Error ? error.message : 'unavailable'}`);
				}
			} else {
				let picked = 0;
				for (const mint of trading.favorites.slice(0, 5)) {
					if (picked >= 3) break;
					const token = loaded.tokens.tokenMap.get(mint);
					if (!token) continue;
					const proposal = queueProposal(ctx, candidateFromToken(token, 'jupiter'), 'analyst');
					if (proposal) picked += 1;
				}
				state.lastAnalystScanAt = now;
				ctx.actions.push(`analyst-scan:${picked}`);
			}
		}
		if (!ctx.stopped) await processPendingProposals(ctx);
	}

	trading = ctx.trading;
	if (ctx.trading !== loaded.trading) tradingChanged = true;
	state.lossStreak = lossStreak(trading);
	if (ctx.actions.length > 0 || ctx.errors.length > 0 || ctx.stopped) {
		markServerAutomation(state, {
			lastRunAt: now,
			lastAction: `run-${agentId}: ${ctx.actions.slice(-4).join(', ')}`.slice(0, 240),
			lastError: ctx.stopReason ?? ctx.errors[0] ?? null
		});
	}
	await saveTeamUser(
		auth.uid,
		{ agent: state, trading, agentDirty: true, tradingDirty: tradingChanged || loaded.hasTradingDoc === false },
		{ saveAgent: true, saveTrading: tradingChanged || loaded.tradingDirty || !loaded.hasTradingDoc }
	);
	return json(
		{
			ok: true,
			agent: agentId,
			actions: ctx.actions,
			errors: ctx.errors,
			stopped: ctx.stopped,
			stopReason: ctx.stopReason ?? null,
			source: hasOpenRouterKey() ? 'live' : 'simulated',
			agentState: state,
			tradingState: trading
		},
		{ headers: { 'cache-control': 'no-store' } }
	);
};
