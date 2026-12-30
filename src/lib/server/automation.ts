import {
	DEFAULT_WHALE_SCRAPER_STATE,
	WHALE_SCRAPER_INTERVAL_MS,
	WHALE_SCRAPER_WALLET_LIMIT
} from '#lib/agent/defaults.ts';
import type {
	AgentStateV2,
	FilterLogEntry,
	ServerAutomationState,
	WhaleSignal
} from '#lib/agent/types.ts';
import type { AuthContext, UserProfile } from '#lib/auth/types.ts';
import { normalizeUsage, todayWib } from '#lib/auth/types.ts';
import { fillTriggeredLimitOrders, lossStreak } from '#lib/trading/engine.ts';
import type { TradingStateV2 } from '#lib/trading/types.ts';
import { listAllUsers } from './auth.ts';
import { getFirestoreDocument, updateFirestoreDocument } from './firebase.ts';
import { discoverNewTokens } from './newTokens.ts';
import { resolveTokens } from './tokenInfo.ts';
import { saveUserState } from './state.ts';
import { createQuotaController, loadTeamUser, markServerAutomation } from './teamService.ts';
import {
	addProposalsFromCandidates,
	candidateFromToken,
	createPipelineContext,
	effectiveAgentEnabled,
	ensureLossStreakPause,
	ensureWatchPlans,
	processBadNewsAlerts,
	processPendingProposals,
	queueProposal,
	runMarketCheck,
	runPendingReviews,
	shouldRunHunter
} from './teamPipeline.ts';
import { watchPositionTriggers } from './positionPlans.ts';
import { scrapeTopWhales, syncHeliusWebhook } from './whaleScraper.ts';

interface WhaleInboxDoc {
	signals?: WhaleSignal[];
	updatedAt?: number;
}

export interface UserAutomationSummary {
	uid: string;
	email: string;
	actions: string[];
	errors: string[];
}

export interface AutomationCycleSummary {
	trigger: string;
	startedAt: number;
	finishedAt: number;
	durationMs: number;
	usersChecked: number;
	usersProcessed: number;
	actions: string[];
	results: UserAutomationSummary[];
	skipped: boolean;
	error?: string;
}

export interface AutomationRunOptions {
	trigger?: string;
	uid?: string;
	now?: number;
	fetchFn?: typeof fetch;
}

function inboxDocPath(uid: string): string {
	return `users/${encodeURIComponent(uid)}/agentInbox/whaleWebhook`;
}

function authFromProfile(profile: UserProfile, now: number): AuthContext {
	const today = todayWib(now);
	return {
		uid: profile.uid,
		email: profile.email,
		profile,
		usage: normalizeUsage(profile.usage, today),
		today
	};
}

async function ackWhaleInbox(uid: string, ids: string[]): Promise<void> {
	if (ids.length === 0) return;
	const set = new Set(ids);
	const path = inboxDocPath(uid);
	const doc = await getFirestoreDocument<WhaleInboxDoc>(path);
	const current = Array.isArray(doc?.data.signals) ? doc.data.signals : [];
	const remaining = current.filter((signal) => !set.has(signal.id));
	if (remaining.length !== current.length) {
		await updateFirestoreDocument(path, { signals: remaining, updatedAt: Date.now() }, ['signals', 'updatedAt']);
	}
}

interface UserProcessContext {
	user: UserProfile;
	now: number;
	fetchFn: typeof fetch;
	actions: string[];
	errors: string[];
}

async function processUserAutomation(ctx: UserProcessContext): Promise<void> {
	const { user, now, fetchFn, actions, errors } = ctx;
	const auth = authFromProfile(user, now);
	const quota = createQuotaController(auth);
	const uid = user.uid;

	const loaded = await loadTeamUser(uid, fetchFn, now);
	if (!loaded.exists) return;
	const agent: AgentStateV2 = loaded.agent;
	const trading: TradingStateV2 = loaded.trading;
	let agentDirty = loaded.agentDirty;
	let tradingDirty = loaded.tradingDirty;
	let currentTrading = trading;
	const tokens = loaded.tokens.tokens;
	const tokenMap = loaded.tokens.tokenMap;
	const prices = loaded.tokens.prices;
	const solPrice = loaded.tokens.solPrice;

	// 1) Paper limit orders are processed on the server (no LLM).
	if (trading.openOrders.length > 0) {
		const filled = fillTriggeredLimitOrders(trading, prices, { now });
		if (filled.filled.length > 0) {
			currentTrading = filled.state;
			tradingDirty = true;
			actions.push('limit-orders');
		}
		for (const error of filled.errors) errors.push(`limit-orders: ${error.code}`);
	}

	if (!agent.teamEnabled) {
		// Team switch off: nothing AI-related runs. Migration results are still saved.
		if (agentDirty) {
			await saveUserState(uid, 'agent', agent as unknown as Record<string, unknown>);
			agentDirty = false;
		}
		if (tradingDirty) {
			await saveUserState(uid, 'trading', currentTrading as unknown as Record<string, unknown>);
		}
		return;
	}

	let persistedTrading = currentTrading;

	const pipeline = createPipelineContext({
		state: agent,
		trading: currentTrading,
		deps: {
			now,
			fetchFn,
			tokens,
			prices,
			solPrice,
			hasQuota: quota.hasQuota,
			onUsage: quota.onUsage,
			timeBudgetMs: 25_000,
			onCheckpoint: async () => {
				await saveUserState(uid, 'agent', agent as unknown as Record<string, unknown>);
				agentDirty = false;
				if (pipeline.trading !== persistedTrading) {
					currentTrading = pipeline.trading;
					persistedTrading = currentTrading;
					tradingDirty = true;
					await saveUserState(uid, 'trading', currentTrading as unknown as Record<string, unknown>);
					tradingDirty = false;
				}
			}
		},
		actions,
		errors
	});
	agent.lossStreak = lossStreak(currentTrading);

	// 2) Plans and reviews first: they protect open positions.
	await ensureWatchPlans(pipeline);
	if (!pipeline.stopped) {
		const triggers = watchPositionTriggers(agent, currentTrading, prices, now);
		for (const review of triggers.reviews) {
			actions.push(`trigger:${review.trigger}:${review.symbol}`);
		}
		if (triggers.changed) agentDirty = true;

		const researcherEnabled = effectiveAgentEnabled(agent, 'researcher', now);
		const newsDue =
			!agent.lastResearcherNewsAt ||
			now - agent.lastResearcherNewsAt >= agent.schedules.researcherNewsMinutes * 60_000;
		if (researcherEnabled && newsDue) {
			await processBadNewsAlerts(pipeline, { autoProcess: false });
			agent.lastResearcherNewsAt = now;
			agentDirty = true;
		}
		await runPendingReviews(pipeline);
		if (pipeline.trading !== currentTrading) {
			currentTrading = pipeline.trading;
			tradingDirty = true;
		}
	}

	// 3) Loss-streak pause: Advocate requests, Supervisor decides (Advocate off = not enforced).
	if (!pipeline.stopped) {
		await ensureLossStreakPause(pipeline);
	}

	// 4) Supervisor market check on schedule.
	if (!pipeline.stopped) {
		const marketDue =
			!agent.lastSupervisorMarketAt ||
			now - agent.lastSupervisorMarketAt >= agent.schedules.supervisorMarketMinutes * 60_000;
		if (marketDue) await runMarketCheck(pipeline);
	}

	// 5) Optional whale input: only when the user turned "Use whale signals" on.
	if (!pipeline.stopped && agent.hunterUseWhaleSignals) {
		const scraperState = agent.scraperState ?? { ...DEFAULT_WHALE_SCRAPER_STATE };
		const lastScrape = scraperState.lastRunAt;
		const lastAttempt = agent.serverAutomation?.lastScrapeAttemptAt ?? null;
		const dueByInterval = lastScrape === null || now - lastScrape >= WHALE_SCRAPER_INTERVAL_MS;
		const throttled = lastAttempt !== null && now - lastAttempt < 5 * 60_000;
		if (dueByInterval && !throttled) {
			scraperState.lastRunStatus = 'running';
			scraperState.lastRunError = null;
			agent.scraperState = scraperState;
			try {
				const existingWhales = agent.whales.map((wallet) => ({
					address: wallet.address,
					label: wallet.label,
					winRatePct: wallet.winRatePct,
					avgTradeUsd: wallet.avgTradeUsd,
					active: wallet.active,
					addedAt: wallet.addedAt,
					source: wallet.source ?? 'manual'
				}));
				const scraped = await scrapeTopWhales(fetchFn, {
					existingWhales,
					limit: WHALE_SCRAPER_WALLET_LIMIT,
					now
				});
				const requestOrigin =
					process.env.PUBLIC_APP_URL?.trim() ||
					process.env.ORIGIN?.trim() ||
					`http://127.0.0.1:${process.env.PORT || 3000}`;
				const webhook = await syncHeliusWebhook(fetchFn, {
					uid,
					addresses: scraped.whales.map((wallet) => wallet.address),
					existingWebhookId: scraperState.webhookId,
					requestOrigin
				});
				const finishedAt = scraped.updatedAt || now;
				agent.whales = scraped.whales;
				agent.scraperState = {
					...scraperState,
					lastRunAt: finishedAt,
					lastRunStatus: 'success',
					lastRunSource: scraped.source,
					lastRunError: null,
					positionsUpdated: scraped.positionsUpdated,
					webhookAvailable: Boolean(webhook.available),
					webhookRegistered: Boolean(webhook.registered),
					webhookId: webhook.webhookId ?? scraperState.webhookId,
					webhookRegisteredAt: webhook.registered
						? (scraperState.webhookRegisteredAt ?? finishedAt)
						: scraperState.webhookRegisteredAt,
					webhookError: webhook.error ?? null
				};
				markServerAutomation(agent, {
					lastScrapeAttemptAt: finishedAt,
					lastError: null
				});
				agentDirty = true;
				actions.push(`whale-scraper:${scraped.positionsUpdated}`);
			} catch (error) {
				const message = error instanceof Error ? error.message : 'The Whale Scrapper failed to run.';
				agent.scraperState = { ...scraperState, lastRunStatus: 'error', lastRunError: message };
				markServerAutomation(agent, { lastScrapeAttemptAt: now, lastError: message });
				agentDirty = true;
				errors.push(`whale-scraper: ${message}`);
			}
		}

		try {
			const inboxDoc = await getFirestoreDocument<WhaleInboxDoc>(inboxDocPath(uid));
			const inbox = Array.isArray(inboxDoc?.data.signals) ? inboxDoc.data.signals : [];
			const known = new Set(agent.whaleSignals.map((signal) => signal.id));
			const incoming = inbox
				.filter((signal) => signal && typeof signal.id === 'string' && !known.has(signal.id))
				.slice(0, 10);
			if (incoming.length > 0) {
				const processedIds: string[] = [];
				for (const rawSignal of incoming) {
					const signal: WhaleSignal = {
						...rawSignal,
						source: rawSignal.source ?? 'webhook',
						status: rawSignal.status ?? 'new'
					};
					agent.whaleSignals = [signal, ...agent.whaleSignals].slice(0, 30);
					processedIds.push(signal.id);
				}
				agent.scraperState = {
					...(agent.scraperState ?? scraperState),
					webhookLastEventAt: Math.max(
						Number(agent.scraperState?.webhookLastEventAt) || 0,
						...incoming.map((signal) => Number(signal.timestamp) || now)
					)
				};
				await ackWhaleInbox(uid, processedIds);
				agentDirty = true;
				actions.push(`whale-inbox:${processedIds.length}`);
			}
		} catch (error) {
			errors.push(`whale-inbox: ${error instanceof Error ? error.message : 'unknown'}`);
		}
	}

	// 6) Scheduled scans: Hunter, Researcher trend, Analyst watchlist.
	const analystEnabled = effectiveAgentEnabled(agent, 'analyst', now);

	if (!pipeline.stopped) {
		const hunterEnabled = shouldRunHunter(agent, now);
		const hunterDue =
			!agent.lastHunterScanAt || now - agent.lastHunterScanAt >= agent.schedules.hunterMinutes * 60_000;
		if (hunterEnabled && hunterDue) {
			const discovered = await discoverNewTokens({
				fetchFn,
				tokens: pipeline.deps.tokens,
				now,
				thresholds: agent.hunterThresholds,
				hunterUseWhaleSignals: agent.hunterUseWhaleSignals,
				whaleSignals: agent.hunterUseWhaleSignals ? agent.whaleSignals : [],
				whales: agent.hunterUseWhaleSignals ? agent.whales : []
			});
			for (const sourceError of discovered.errors) {
				errors.push(`hunter source ${sourceError.source}: ${sourceError.error}`);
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
				agent.filterLog = [entry, ...agent.filterLog].slice(0, 80);
				if (rejected.candidate.source === 'whale' && rejected.candidate.whale) {
					markWhaleSignals(agent.whaleSignals, rejected.candidate.mint, rejected.candidate.symbol, rejected.candidate.whale.address, 'blocked');
				}
				actions.push(`filter-rejected:${rejected.candidate.symbol}`);
			}
			const created = addProposalsFromCandidates(pipeline, discovered.survivors);
			for (const candidate of discovered.survivors) {
				if (candidate.source === 'whale' && candidate.whale) {
					markWhaleSignals(agent.whaleSignals, candidate.mint, candidate.symbol, candidate.whale.address, 'debated');
				}
			}
			agent.lastHunterScanAt = now;
			agentDirty = true;
			actions.push(`hunter-scan:${discovered.survivors.length}/${discovered.candidates.length}`);
			if (created.length === 0 && discovered.survivors.length > 0) {
				actions.push('hunter-scan:no-new-proposal');
			}
		}

		const researcherEnabled = effectiveAgentEnabled(agent, 'researcher', now);
		const trendDue =
			!agent.lastResearcherTrendAt ||
			now - agent.lastResearcherTrendAt >= agent.schedules.researcherTrendMinutes * 60_000;
		if (researcherEnabled && analystEnabled && trendDue && !pipeline.stopped) {
			agent.lastResearcherTrendAt = now;
			agentDirty = true;
			let picked = 0;
			try {
				const context = await pipeline.services.getMarketContext();
				for (const item of context.trending.slice(0, 6)) {
					if (picked >= 2) break;
					let token = tokenMap.get(item.mint);
					if (!token) {
						const resolved = await resolveTokens(fetchFn, [item.mint]);
						token = resolved[0];
						if (token) {
							tokenMap.set(token.mint, token);
							tokens.push(token);
							if (token.price > 0 && prices instanceof Map) prices.set(token.mint, token.price);
						}
					}
					if (!token) continue;
					const proposal = queueProposal(pipeline, candidateFromToken(token, 'jupiter'), 'researcher');
					if (proposal) picked += 1;
				}
			} catch (error) {
				errors.push(`researcher-trend: ${error instanceof Error ? error.message : 'unavailable'}`);
			}
			actions.push(`researcher-trend-scan:${picked}`);
		}

		const analystDue =
			!agent.lastAnalystScanAt || now - agent.lastAnalystScanAt >= agent.schedules.analystMinutes * 60_000;
		if (analystEnabled && analystDue && !pipeline.stopped) {
			agent.lastAnalystScanAt = now;
			agentDirty = true;
			let picked = 0;
			for (const mint of currentTrading.favorites.slice(0, 5)) {
				if (picked >= 3) break;
				const token = tokenMap.get(mint);
				if (!token) continue;
				const proposal = queueProposal(pipeline, candidateFromToken(token, 'jupiter'), 'analyst');
				if (proposal) picked += 1;
			}
			actions.push(`analyst-scan:${picked}`);
		}
	}

	// 7) Advance pending proposals through their stages.
	if (!pipeline.stopped) await processPendingProposals(pipeline);

	// 8) Refresh facts and save.
	agent.lossStreak = lossStreak(pipeline.trading);
	if (pipeline.trading !== currentTrading) {
		currentTrading = pipeline.trading;
		tradingDirty = true;
	}
	if (agentDirty && actions.length === 0 && errors.length === 0) {
		await saveUserState(uid, 'agent', agent as unknown as Record<string, unknown>);
		agentDirty = false;
	}
	if (actions.length > 0 || errors.length > 0 || pipeline.stopped) {
		const serverState: ServerAutomationState = {
			...(agent.serverAutomation ?? {}),
			lastRunAt: now,
			lastAction: actions.length > 0 ? actions.slice(-6).join(', ').slice(0, 240) : agent.serverAutomation?.lastAction ?? null,
			lastError: pipeline.stopReason ?? errors[0] ?? null
		};
		agent.serverAutomation = serverState;
		agentDirty = true;
	}
	if (agentDirty) {
		await saveUserState(uid, 'agent', agent as unknown as Record<string, unknown>);
	}
	if (tradingDirty) {
		await saveUserState(uid, 'trading', currentTrading as unknown as Record<string, unknown>);
	}
}

function markWhaleSignals(
	signals: WhaleSignal[],
	mint: string,
	symbol: string,
	walletAddress: string,
	status: WhaleSignal['status']
): void {
	const upper = symbol.toUpperCase();
	for (const signal of signals) {
		if (signal.status !== 'new') continue;
		const sameWallet = signal.walletAddress === walletAddress;
		const sameToken = signal.mint === mint || signal.symbol.toUpperCase() === upper;
		if (sameWallet && sameToken) signal.status = status;
	}
}

export function isAutomationCycleRunning(): boolean {
	return activeCycle !== null;
}

let activeCycle: Promise<AutomationCycleSummary> | null = null;

/**
 * Runs one server automation cycle for all approved users: limit orders, team plans and
 * reviews, scheduled scans and pending proposals, plus the optional whale scrapper.
 */
export function runAutomationCycle(options: AutomationRunOptions = {}): Promise<AutomationCycleSummary> {
	if (activeCycle) {
		const now = Date.now();
		return Promise.resolve({
			trigger: options.trigger ?? 'scheduler',
			startedAt: now,
			finishedAt: now,
			durationMs: 0,
			usersChecked: 0,
			usersProcessed: 0,
			actions: [],
			results: [],
			skipped: true
		});
	}
	activeCycle = executeAutomationCycle(options).finally(() => {
		activeCycle = null;
	});
	return activeCycle;
}

async function executeAutomationCycle(options: AutomationRunOptions): Promise<AutomationCycleSummary> {
	const startedAt = Date.now();
	const now = options.now ?? startedAt;
	const fetchFn = options.fetchFn ?? fetch;
	const trigger = options.trigger ?? 'scheduler';
	const { users } = await listAllUsers();
	let targets = users.filter((user) => user.status === 'approved');
	if (options.uid) targets = targets.filter((user) => user.uid === options.uid);

	const results: UserAutomationSummary[] = [];
	const allActions: string[] = [];
	let usersProcessed = 0;

	for (const user of targets) {
		const actions: string[] = [];
		const errors: string[] = [];
		try {
			await processUserAutomation({ user, now, fetchFn, actions, errors });
			if (actions.length > 0) usersProcessed += 1;
		} catch (error) {
			errors.push(error instanceof Error ? error.message : 'unknown');
		}
		allActions.push(...actions.map((action) => `${user.uid}:${action}`));
		if (actions.length > 0 || errors.length > 0) {
			results.push({ uid: user.uid, email: user.email, actions, errors });
		}
	}

	const finishedAt = Date.now();
	return {
		trigger,
		startedAt,
		finishedAt,
		durationMs: finishedAt - startedAt,
		usersChecked: targets.length,
		usersProcessed,
		actions: allActions,
		results,
		skipped: false
	};
}

export { getSolanaMarkets } from './markets.ts';
export { loadTeamTokens } from './teamService.ts';
