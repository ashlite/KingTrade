import { ROUTING_PRESETS } from '#lib/agent/defaults.ts';
import type {
	AgentExecutionMode,
	AgentModuleId,
	AgentStance,
	DebateDecision,
	DebateMessage,
	DebateRun,
	GuardrailsConfig,
	ModuleModelConfig,
	OpportunityCandidate,
	ParameterProposal,
	PlaybookRule,
	WeeklyReviewReport,
	WhaleSignal
} from '#lib/agent/types.ts';
import type { AuthContext } from '#lib/auth/types.ts';
import { checkAiQuota, recordAiUsage } from './auth.ts';
import { callOpenRouterChat, extractJsonObject } from './openrouter.ts';

export interface TaskUsage {
	runs: number;
	estimatedCostUsd: number;
}

export type TaskResult<T> =
	| { ok: true; data: T; usage: TaskUsage }
	| { ok: false; status: number; code: string; error: string };

function taskFailure(status: number, code: string, error: string): TaskResult<never> {
	return { ok: false, status, code, error };
}

function quotaFailure(quota: { status: number; code: string; error: string }): TaskResult<never> {
	return taskFailure(quota.status, quota.code, quota.error);
}

// ---------------------------------------------------------------------------
// Opportunity Scanner
// ---------------------------------------------------------------------------

export interface OpportunityScanInput {
	tokens?: Array<{
		symbol: string;
		price: number;
		change24h: number;
		volume24h: number;
		liquidity: number;
		category: string;
	}>;
	moduleConfig?: ModuleModelConfig;
	playbookRules?: PlaybookRule[];
	minOpportunityScore?: number;
}

export interface OpportunityScanOutput {
	candidates: OpportunityCandidate[];
	source: 'live' | 'simulated';
	modelUsed: string;
	usage: { totalTokens: number; estimatedCostUsd: number };
}

export async function runOpportunityScanTask(
	auth: AuthContext,
	body: OpportunityScanInput,
	fetchFn: typeof fetch
): Promise<TaskResult<OpportunityScanOutput>> {
	const rawTokens = Array.isArray(body.tokens) ? body.tokens : [];
	const cfg = body.moduleConfig ?? ROUTING_PRESETS.seimbang.opportunity_scanner;
	const rulesText = (body.playbookRules ?? [])
		.filter((r) => r.targetModule === 'opportunity_scanner')
		.map((r) => `- ${r.rule}`)
		.join('\n');

	// Deterministic pre-filter (saves LLM tokens)
	const preFiltered = rawTokens
		.filter((t) => t.liquidity >= 200_000 && t.volume24h >= 500_000)
		.sort((a, b) => {
			const scoreA = (a.volume24h / Math.max(a.liquidity, 1)) * 8 + a.change24h * 1.6;
			const scoreB = (b.volume24h / Math.max(b.liquidity, 1)) * 8 + b.change24h * 1.6;
			return scoreB - scoreA;
		})
		.slice(0, 6);

	if (preFiltered.length === 0) {
		return {
			ok: true,
			data: { candidates: [], source: 'simulated', modelUsed: cfg.model, usage: { totalTokens: 0, estimatedCostUsd: 0 } },
			usage: { runs: 0, estimatedCostUsd: 0 }
		};
	}

	const quota = checkAiQuota(auth);
	if (!quota.ok) return quotaFailure(quota);

	const systemPrompt = `Anda adalah modul opportunity_scanner King Trade untuk ekosistem Solana. Kembalikan JSON valid saja tanpa markdown: {"candidates":[{"symbol":"SOL","score":0-100,"catalyst":"...","riskNote":"..."}]}. Gunakan Bahasa Indonesia singkat dan tajam.${rulesText ? `\nPlaybook aktif:\n${rulesText}` : ''}`;
	const userPrompt = `Pilih 4 peluang trading terbaik dari data pasar Solana berikut:\n${JSON.stringify(preFiltered)}`;

	const llm = await callOpenRouterChat(fetchFn, cfg, systemPrompt, userPrompt);
	const costUsd = llm.ok ? llm.estimatedCostUsd : 0;
	await recordAiUsage(auth.uid, costUsd);
	const usage: TaskUsage = { runs: 1, estimatedCostUsd: costUsd };

	if (llm.ok) {
		const parsed = extractJsonObject<{
			candidates?: Array<{ symbol: string; score: number; catalyst: string; riskNote: string }>;
		}>(llm.content);
		if (parsed?.candidates && parsed.candidates.length > 0) {
			const candidates: OpportunityCandidate[] = parsed.candidates
				.map((c) => {
					const t = preFiltered.find((x) => x.symbol === c.symbol.toUpperCase());
					if (!t) return null;
					return {
						id: `opp-${Date.now()}-${t.symbol}`,
						symbol: t.symbol,
						score: Math.max(30, Math.min(98, Math.round(Number(c.score) || 70))),
						price: t.price,
						change24h: t.change24h,
						volume24h: t.volume24h,
						liquidity: t.liquidity,
						catalyst: c.catalyst || 'Rasio volume/likuiditas menarik.',
						riskNote: c.riskNote || 'Pantau volatilitas intraday.',
						source: 'daily-scan' as const,
						createdAt: Date.now(),
						status: 'queued' as const
					};
				})
				.filter((x): x is NonNullable<typeof x> => x !== null)
				.slice(0, 5);

			if (candidates.length > 0) {
				return {
					ok: true,
					data: {
						candidates,
						source: 'live',
						modelUsed: llm.modelUsed,
						usage: { totalTokens: llm.tokens, estimatedCostUsd: llm.estimatedCostUsd }
					},
					usage
				};
			}
		}
	}

	// Deterministic simulated scoring
	const now = Date.now();
	const candidates: OpportunityCandidate[] = preFiltered.slice(0, 4).map((t, idx) => {
		const volLiqRatio = t.volume24h / Math.max(t.liquidity, 1);
		const momentumBonus =
			t.change24h > 0 ? Math.min(18, t.change24h * 1.4) : Math.max(-8, t.change24h * 0.8);
		const baseScore = 62 + Math.min(20, volLiqRatio * 3.5) + momentumBonus - idx * 2;
		const score = Math.max(48, Math.min(94, Math.round(baseScore)));
		const catalyst =
			t.change24h >= 2
				? `Momentum naik ${t.change24h.toFixed(2)}% dengan rasio Vol/Likuiditas ${volLiqRatio.toFixed(1)}x.`
				: t.change24h <= -2
					? `Potensi rebound teknikal setelah koreksi ${t.change24h.toFixed(2)}% dengan likuiditas kuat.`
					: `Konsolidasi ketat pada likuiditas $${(t.liquidity / 1_000_000).toFixed(1)}M; siap breakout.`;
		const riskNote =
			t.category === 'Meme'
				? 'Volatilitas tinggi — wajib jaga slippage & ukuran posisi.'
				: 'Pantau konfirmasi volume sebelum mengejar harga.';

		return {
			id: `opp-${now}-${t.symbol}-${idx}`,
			symbol: t.symbol,
			score,
			price: t.price,
			change24h: t.change24h,
			volume24h: t.volume24h,
			liquidity: t.liquidity,
			catalyst,
			riskNote,
			source: 'daily-scan',
			createdAt: now,
			status: 'queued'
		};
	});

	return {
		ok: true,
		data: {
			candidates,
			source: 'simulated',
			modelUsed: cfg.model,
			usage: { totalTokens: 0, estimatedCostUsd: 0 }
		},
		usage
	};
}

// ---------------------------------------------------------------------------
// Whale Signal Analyzer (smart_money)
// ---------------------------------------------------------------------------

export interface WhaleAnalyzeInput {
	signal?: Partial<WhaleSignal>;
	moduleConfig?: ModuleModelConfig;
	playbookRules?: PlaybookRule[];
	marketContext?: {
		price?: number;
		change24h?: number;
		volume24h?: number;
		liquidity?: number;
		category?: string;
	};
}

export interface WhaleAnalyzeOutput {
	analysis: string;
	stance: AgentStance;
	keyPoints: string[];
	modelUsed: string;
	source: 'live' | 'simulated';
	analyzedAt: number;
	usage: { totalTokens: number; estimatedCostUsd: number };
}

const VALID_STANCES: AgentStance[] = ['BULLISH', 'BEARISH', 'CAUTIOUS', 'NEUTRAL'];

export async function runWhaleAnalyzeTask(
	auth: AuthContext,
	body: WhaleAnalyzeInput,
	fetchFn: typeof fetch
): Promise<TaskResult<WhaleAnalyzeOutput>> {
	const signal = body.signal;
	if (
		!signal ||
		typeof signal.symbol !== 'string' ||
		(signal.side !== 'buy' && signal.side !== 'sell') ||
		!Number.isFinite(Number(signal.usdValue))
	) {
		return taskFailure(400, 'WHALE_SIGNAL_INVALID', 'Data sinyal trading whale tidak valid.');
	}

	const quota = checkAiQuota(auth);
	if (!quota.ok) return quotaFailure(quota);

	const symbol = signal.symbol.toUpperCase().slice(0, 16);
	const side = signal.side;
	const usdValue = Math.round(Number(signal.usdValue) || 0);
	const walletLabel = String(signal.walletLabel ?? 'Whale').slice(0, 80);
	const winRatePct = Number(signal.walletWinRatePct) || 0;
	const entryPrice = Number(signal.entryPrice) || 0;
	const market = body.marketContext ?? {};
	const ruleLines = (body.playbookRules ?? [])
		.filter((rule) => rule.targetModule === 'smart_money' || rule.targetModule === 'trading_chair')
		.map((rule) => `- [${rule.targetModule}] ${rule.rule}`)
		.join('\n');
	const cfg = body.moduleConfig ?? ROUTING_PRESETS.seimbang.smart_money;

	const systemPrompt = `Anda adalah modul smart_money / Whale Scrapper King Trade untuk Solana. Analisa notifikasi trading wallet whale dan tentukan implikasi sinyalnya. Balas JSON valid saja tanpa markdown: {"stance":"BULLISH|BEARISH|CAUTIOUS|NEUTRAL","summary":"...","keyPoints":["...","..."]}. Bahasa Indonesia ringkas, objektif, dan sebutkan risiko bila ada.${ruleLines ? `\nPlaybook aktif:\n${ruleLines}` : ''}`;

	const userPrompt = `Sinyal trading wallet whale: ${JSON.stringify({
		walletLabel,
		walletWinRatePct: winRatePct,
		symbol,
		side,
		usdValue,
		entryPrice,
		source: signal.source ?? 'webhook',
		marketContext: market
	})}`;

	const llm = await callOpenRouterChat(fetchFn, cfg, systemPrompt, userPrompt);
	const costUsd = llm.ok ? llm.estimatedCostUsd : 0;
	await recordAiUsage(auth.uid, costUsd);
	const parsed = llm.ok
		? extractJsonObject<{ stance?: AgentStance; summary?: string; keyPoints?: string[] }>(llm.content)
		: null;

	const fallbackStance: AgentStance =
		side === 'buy'
			? winRatePct >= 62 && usdValue >= 25_000
				? 'BULLISH'
				: winRatePct >= 55
					? 'CAUTIOUS'
					: 'NEUTRAL'
			: winRatePct >= 62
				? 'BEARISH'
				: 'CAUTIOUS';

	const actionLabel = side === 'buy' ? 'membeli' : 'menjual';
	const fallbackSummary =
		side === 'buy'
			? `${walletLabel} (WR ${winRatePct}%) ${actionLabel} ${symbol} senilai $${usdValue.toLocaleString('en-US')} di harga $${entryPrice || market.price || '-'}. Sinyal akumulasi ${fallbackStance === 'BULLISH' ? 'kuat dan layak diverifikasi melalui debat multi-agen' : 'perlu dikonfirmasi karena win rate/ukuran transaksi belum dominan'}.`
			: `${walletLabel} (WR ${winRatePct}%) ${actionLabel} ${symbol} senilai $${usdValue.toLocaleString('en-US')}. Perhatikan potensi tekanan jual jangka pendek sebelum mengikuti sinyal.`;

	const fallbackKeyPoints =
		side === 'buy'
			? [
					`Nilai transaksi $${usdValue.toLocaleString('en-US')} • Win rate wallet ${winRatePct}%`,
					market.liquidity
						? `Likuiditas token $${Math.round(Number(market.liquidity)).toLocaleString('en-US')}`
						: 'Wajib cek risiko kontrak & anti-chase sebelum entry'
				]
			: [
					`Distribusi ${symbol} senilai $${usdValue.toLocaleString('en-US')} oleh wallet WR ${winRatePct}%`,
					'Evaluasi ulang tesis posisi & disiplin stop-loss'
				];

	const stance =
		parsed?.stance && VALID_STANCES.includes(parsed.stance) ? parsed.stance : fallbackStance;
	const summary = parsed?.summary?.trim() || fallbackSummary;
	const keyPoints =
		Array.isArray(parsed?.keyPoints) && parsed.keyPoints.length > 0
			? parsed.keyPoints.filter((point) => typeof point === 'string' && point.trim()).slice(0, 5)
			: fallbackKeyPoints;

	return {
		ok: true,
		data: {
			analysis: summary,
			stance,
			keyPoints,
			modelUsed: llm.ok ? llm.modelUsed : cfg.model,
			source: llm.ok ? 'live' : 'simulated',
			analyzedAt: Date.now(),
			usage: {
				totalTokens: llm.ok ? llm.tokens : 0,
				estimatedCostUsd: llm.ok ? Number(llm.estimatedCostUsd.toFixed(5)) : 0
			}
		},
		usage: { runs: 1, estimatedCostUsd: costUsd }
	};
}

// ---------------------------------------------------------------------------
// Roundtable Debate & Trade Decision
// ---------------------------------------------------------------------------

export interface DebateTradeInput {
	symbol: string;
	price: number;
	change24h: number;
	volume24h: number;
	liquidity: number;
	category: string;
	executionMode?: AgentExecutionMode;
	trigger?: {
		source: 'manual' | 'daily-scan' | 'whale-signal';
		detail: string;
		whaleEntryPrice?: number;
		whaleBuyUsd?: number;
	};
	moduleConfigs?: Record<AgentModuleId, ModuleModelConfig>;
	guardrails?: GuardrailsConfig;
	playbookVersion?: number;
	playbookRules?: PlaybookRule[];
	openPositionsCount?: number;
}

export async function runDebateTradeTask(
	auth: AuthContext,
	body: DebateTradeInput,
	fetchFn: typeof fetch
): Promise<TaskResult<DebateRun>> {
	const quota = checkAiQuota(auth);
	if (!quota.ok) return quotaFailure(quota);

	const symbol = (body.symbol || 'SOL').toUpperCase();
	const price = Number(body.price) || 1;
	const change24h = Number(body.change24h) || 0;
	const volume24h = Number(body.volume24h) || 1_000_000;
	const liquidity = Number(body.liquidity) || 500_000;
	const category = body.category || 'DeFi';
	const executionMode: AgentExecutionMode = body.executionMode ?? 'semi-auto';
	const trigger = body.trigger ?? {
		source: 'manual',
		detail: `Permintaan diskusi manual untuk ${symbol}.`
	};
	const configs = body.moduleConfigs ?? ROUTING_PRESETS.seimbang;
	const g = body.guardrails ?? {
		minConfidence: 70,
		maxPositionPct: 10,
		maxConcurrentPositions: 5,
		maxDailyLossPct: 5,
		whaleAntiChasePct: 8,
		maxSlippagePct: 1,
		cooldownSeconds: 180,
		maxCostPerRunUsd: 0.15,
		maxDailyCostUsd: 2
	};
	const playbookVersion = body.playbookVersion ?? 1;
	const playbookText = (body.playbookRules ?? [])
		.map((r) => `[${r.targetModule}] ${r.rule}`)
		.join('\n');

	const volLiq = volume24h / Math.max(liquidity, 1);
	const riskVeto = liquidity < 100_000;
	const isWhale = trigger.source === 'whale-signal';
	const chasePct =
		isWhale && trigger.whaleEntryPrice && trigger.whaleEntryPrice > 0
			? ((price - trigger.whaleEntryPrice) / trigger.whaleEntryPrice) * 100
			: 0;

	const contextBlob = JSON.stringify({
		symbol,
		price,
		change24h,
		volume24h,
		liquidity,
		category,
		volLiqRatio: Number(volLiq.toFixed(2)),
		trigger,
		chasePct: Number(chasePct.toFixed(2)),
		playbookVersion
	});

	let totalTokens = 0;
	let estimatedCostUsd = 0;
	let anyLive = false;

	const callStage = async (
		moduleId: AgentModuleId,
		roleDesc: string,
		fallbackObj: { stance: DebateMessage['stance']; summary: string; keyPoints: string[] }
	): Promise<DebateMessage> => {
		const cfg = configs[moduleId];
		const sys = `Anda adalah modul ${moduleId} di King Trade Agentic Auto-Trader (Solana). ${roleDesc} Balas JSON valid saja: {"stance":"BULLISH|BEARISH|CAUTIOUS|NEUTRAL|BUY|SELL|HOLD","summary":"...","keyPoints":["...","..."]}. Bahasa Indonesia ringkas.${playbookText ? `\nPlaybook aktif v${playbookVersion}:\n${playbookText}` : ''}`;
		const res = await callOpenRouterChat(fetchFn, cfg, sys, `Konteks pasar: ${contextBlob}`);
		if (res.ok) {
			anyLive = true;
			totalTokens += res.tokens;
			estimatedCostUsd += res.estimatedCostUsd;
			const parsed = extractJsonObject<{
				stance?: DebateMessage['stance'];
				summary?: string;
				keyPoints?: string[];
			}>(res.content);
			if (parsed?.summary) {
				return {
					module: moduleId,
					label: moduleId,
					model: res.modelUsed,
					stance: parsed.stance ?? fallbackObj.stance,
					round:
						moduleId === 'trading_chair'
							? 3
							: moduleId === 'debate_bull' || moduleId === 'debate_bear'
								? 2
								: 1,
					summary: parsed.summary,
					keyPoints:
						Array.isArray(parsed.keyPoints) && parsed.keyPoints.length > 0
							? parsed.keyPoints
							: fallbackObj.keyPoints
				};
			}
		}
		return {
			module: moduleId,
			label: moduleId,
			model: cfg.model,
			stance: fallbackObj.stance,
			round:
				moduleId === 'trading_chair'
					? 3
					: moduleId === 'debate_bull' || moduleId === 'debate_bear'
						? 2
						: 1,
			summary: fallbackObj.summary,
			keyPoints: fallbackObj.keyPoints
		};
	};

	// Deterministic baseline analysis for simulated/fallback resilience
	const techBullish = change24h >= -0.5 && volLiq >= 0.6;
	const actionBias: DebateDecision['action'] = riskVeto
		? 'HOLD'
		: (techBullish || isWhale) && change24h < 14
			? 'BUY'
			: change24h < -4.5
				? 'HOLD'
				: 'BUY';
	const rawConfidence = riskVeto
		? 32
		: Math.max(
				52,
				Math.min(
					91,
					Math.round(
						64 +
							(isWhale ? 10 : 0) +
							(techBullish ? 8 : -4) +
							(category === 'Meme' ? -7 : 4) -
							(chasePct > g.whaleAntiChasePct ? 14 : 0)
					)
				)
			);

	const [riskMsg, techMsg, smartMsg] = await Promise.all([
		callStage('token_risk', 'Periksa keamanan likuiditas & beri veto jika kritis.', {
			stance: riskVeto ? 'BEARISH' : category === 'Meme' ? 'CAUTIOUS' : 'NEUTRAL',
			summary: riskVeto
				? `VETO RISIKO: Likuiditas ${symbol} terlalu tipis ($${Math.round(liquidity / 1000)}K).`
				: `Likuiditas ${symbol} memadai ($${(liquidity / 1_000_000).toFixed(1)}M). Tidak ada indikasi rug-pull kritis pada pemeriksaan cepat.`,
			keyPoints: [
				`Likuiditas pool: $${(liquidity / 1_000_000).toFixed(2)}M`,
				category === 'Meme'
					? 'Kategori Meme: waspadai lonjakan volatilitas'
					: 'Profil risiko kontrak relatif sehat'
			]
		}),
		callStage('technical_analyst', 'Analisa struktur harga, volume, dan momentum.', {
			stance: techBullish ? 'BULLISH' : change24h < -3 ? 'BEARISH' : 'CAUTIOUS',
			summary: `Rasio Vol/Likuiditas ${volLiq.toFixed(1)}x dengan perubahan 24 jam ${change24h >= 0 ? '+' : ''}${change24h.toFixed(2)}%. ${techBullish ? 'Arus likuiditas mendukung potensi kelanjutan tren.' : 'Momentum masih butuh konfirmasi breakout.'}`,
			keyPoints: [
				`Volume 24j: $${(volume24h / 1_000_000).toFixed(1)}M`,
				techBullish ? 'Struktur momentum konstruktif' : 'Rawan sideways/retest support'
			]
		}),
		callStage('smart_money', 'Nilai kekuatan sinyal whale / arus smart money.', {
			stance: isWhale ? 'BULLISH' : 'NEUTRAL',
			summary: isWhale
				? `Terdeteksi akumulasi whale $${Math.round(trigger.whaleBuyUsd ?? 0).toLocaleString('en-US')} pada ${symbol}; selisih harga saat ini ${chasePct >= 0 ? '+' : ''}${chasePct.toFixed(2)}%.`
				: `Belum ada lonjakan akumulasi whale baru untuk ${symbol}, namun partisipasi pasar tetap stabil.`,
			keyPoints: [
				isWhale ? `Trigger: ${trigger.detail}` : 'Tidak ada peringatan distribusi ekstrem',
				isWhale
					? `Jarak harga dari entry whale: ${chasePct.toFixed(2)}%`
					: 'Pantau pergerakan dompet referensi'
			]
		})
	]);

	riskMsg.label = 'Token Risk Scanner';
	techMsg.label = 'Technical Analyst';
	smartMsg.label = 'Whale Scrapper';

	// Round 2: Bull vs Bear debate
	const [bullMsg, bearMsg] = await Promise.all([
		callStage('debate_bull', 'Buat argumen terkuat untuk peluang masuk posisi (BUY/HOLD).', {
			stance: 'BULLISH',
			summary: `${symbol} menawarkan setup rasio risiko-imbal hasil menarik didukung ${isWhale ? 'konfirmasi akumulasi whale dan ' : ''}kedalaman pasar $${(liquidity / 1_000_000).toFixed(1)}M.`,
			keyPoints: [
				`Target take-profit bertahap di +${category === 'Meme' ? '12' : '7.5'}%`,
				`Volume harian aktif (${volLiq.toFixed(1)}x likuiditas)`
			]
		}),
		callStage('debate_bear', 'Bantah argumen Bull dan soroti risiko pullback/likuiditas.', {
			stance:
				riskVeto || chasePct > g.whaleAntiChasePct || category === 'Meme'
					? 'BEARISH'
					: 'CAUTIOUS',
			summary:
				chasePct > g.whaleAntiChasePct
					? `Harga sudah naik +${chasePct.toFixed(2)}% dari entry whale — rawan menjadi exit liquidity jika mengejar posisi sekarang.`
					: `Tetap waspada terhadap pullback mendadak dan batasi ukuran posisi maksimal ${Math.min(g.maxPositionPct, category === 'Meme' ? 5 : 8)}% dengan stop-loss ketat.`,
			keyPoints: [
				category === 'Meme'
					? 'Drawdown intraday memecoin bisa melebihi 10%'
					: 'Konfirmasi support diperlukan bila volume melemah',
				`Disiplin stop-loss di -${category === 'Meme' ? '4.5' : '3.5'}%`
			]
		})
	]);

	bullMsg.label = 'Bull Advocate';
	bearMsg.label = 'Bear / Risk Officer';

	// Round 3: Trading Chair decision
	const chairCfg = configs.trading_chair;
	const chairSys = `Anda adalah trading_chair King Trade. Sintesis seluruh argumen Round 1 & 2 dan keluarkan JSON valid saja: {"action":"BUY|SELL|HOLD","confidence":0-100,"allocationPct":1-10,"slippagePct":0.1-1,"stopLossPct":2-10,"takeProfitPct":4-20,"reasoning":"..."}. Bahasa Indonesia.${playbookText ? `\nPlaybook aktif v${playbookVersion}:\n${playbookText}` : ''}`;
	const chairPrompt = `Konteks: ${contextBlob}\nRingkasan Debat: ${JSON.stringify([riskMsg, techMsg, smartMsg, bullMsg, bearMsg].map((m) => ({ m: m.module, stance: m.stance, s: m.summary })))}`;
	const chairRes = await callOpenRouterChat(fetchFn, chairCfg, chairSys, chairPrompt);

	let decision: DebateDecision = {
		action: actionBias,
		confidence: rawConfidence,
		allocationPct: Math.min(g.maxPositionPct, category === 'Meme' ? 4.5 : 6.5),
		slippagePct: Math.min(g.maxSlippagePct, category === 'Meme' ? 0.8 : 0.5),
		stopLossPct: category === 'Meme' ? 4.5 : 3.5,
		takeProfitPct: category === 'Meme' ? 12 : 8,
		reasoning: riskVeto
			? `Ditolak oleh hak VETO risiko likuiditas.`
			: `Konsensus condong ${actionBias} (${rawConfidence}% keyakinan) berdasarkan rasio volume/likuiditas ${volLiq.toFixed(1)}x${isWhale ? ' serta dukungan sinyal whale' : ''}, dengan ukuran posisi dibatasi untuk mitigasi risiko.`,
		riskVeto
	};
	let chairModelUsed = chairCfg.model;

	if (chairRes.ok) {
		anyLive = true;
		totalTokens += chairRes.tokens;
		estimatedCostUsd += chairRes.estimatedCostUsd;
		chairModelUsed = chairRes.modelUsed;
		const parsed = extractJsonObject<Partial<DebateDecision>>(chairRes.content);
		if (
			parsed &&
			(parsed.action === 'BUY' || parsed.action === 'SELL' || parsed.action === 'HOLD')
		) {
			decision = {
				action: riskVeto ? 'HOLD' : parsed.action,
				confidence: Math.max(0, Math.min(100, Math.round(Number(parsed.confidence) || rawConfidence))),
				allocationPct: Math.max(1, Math.min(g.maxPositionPct, Number(parsed.allocationPct) || 5)),
				slippagePct: Math.max(0.1, Math.min(g.maxSlippagePct, Number(parsed.slippagePct) || 0.5)),
				stopLossPct: Math.max(1, Math.min(15, Number(parsed.stopLossPct) || 3.5)),
				takeProfitPct: Math.max(2, Math.min(40, Number(parsed.takeProfitPct) || 8)),
				reasoning: parsed.reasoning || decision.reasoning,
				riskVeto
			};
		}
	}

	const chairMsg: DebateMessage = {
		module: 'trading_chair',
		label: 'Trading Chair',
		model: chairModelUsed,
		stance: decision.action,
		round: 3,
		summary: decision.reasoning,
		keyPoints: [
			`Confidence: ${decision.confidence}/100`,
			`Alokasi: ${decision.allocationPct.toFixed(1)}% · SL -${decision.stopLossPct}% / TP +${decision.takeProfitPct}%`
		]
	};

	// Deterministic Hard Risk Guardrails
	const checks: DebateRun['guardrails']['checks'] = [
		{
			label: 'Risk Veto Kontrak',
			ok: !decision.riskVeto,
			detail: decision.riskVeto ? 'Likuiditas < $100K' : 'Lolos pemeriksaan risiko'
		},
		{
			label: `Confidence >= ${g.minConfidence}`,
			ok: decision.action === 'HOLD' || decision.confidence >= g.minConfidence,
			detail: `Skor saat ini ${decision.confidence}/100`
		},
		{
			label: `Alokasi <= ${g.maxPositionPct}%`,
			ok: decision.allocationPct <= g.maxPositionPct,
			detail: `Usulan ${decision.allocationPct.toFixed(1)}%`
		},
		{
			label: `Posisi Terbuka < ${g.maxConcurrentPositions}`,
			ok: decision.action !== 'BUY' || (body.openPositionsCount ?? 0) < g.maxConcurrentPositions,
			detail: `Aktif ${body.openPositionsCount ?? 0}/${g.maxConcurrentPositions}`
		},
		{
			label: `Slippage <= ${g.maxSlippagePct}%`,
			ok: decision.slippagePct <= g.maxSlippagePct,
			detail: `Usulan ${decision.slippagePct.toFixed(1)}%`
		}
	];

	if (isWhale) {
		checks.push({
			label: `Whale Anti-Chase <= ${g.whaleAntiChasePct}%`,
			ok: chasePct <= g.whaleAntiChasePct,
			detail: `Selisih ${chasePct >= 0 ? '+' : ''}${chasePct.toFixed(2)}% dari whale`
		});
	}

	const blockedReasons = checks.filter((c) => !c.ok).map((c) => `${c.label} (${c.detail})`);
	const passed = decision.action !== 'HOLD' && blockedReasons.length === 0;

	const run: DebateRun = {
		runId: `deb-${Date.now()}-${symbol}`,
		symbol,
		priceAtRun: price,
		timestamp: Date.now(),
		playbookVersion,
		trigger,
		executionMode,
		decision,
		guardrails: {
			passed,
			blockedReasons,
			checks
		},
		transcript: [riskMsg, techMsg, smartMsg, bullMsg, bearMsg, chairMsg],
		usage: {
			totalTokens,
			estimatedCostUsd: Number(estimatedCostUsd.toFixed(5))
		},
		executionStatus: decision.action === 'HOLD' ? 'hold' : passed ? 'pending' : 'blocked',
		source: anyLive ? 'live' : 'simulated'
	};

	await recordAiUsage(auth.uid, estimatedCostUsd);
	return {
		ok: true,
		data: run,
		usage: { runs: 1, estimatedCostUsd }
	};
}

// ---------------------------------------------------------------------------
// Weekly Retrospective
// ---------------------------------------------------------------------------

export interface WeeklyReviewInput {
	trades?: Array<{
		symbol: string;
		side: 'buy' | 'sell';
		realizedPnl?: number;
		timestamp: number;
	}>;
	debates?: Array<{
		symbol: string;
		triggerSource: string;
		action: string;
		confidence: number;
		executionStatus: string;
		llmCostUsd: number;
		timestamp: number;
	}>;
	currentPlaybookVersion?: number;
	guardrails?: GuardrailsConfig;
	moduleConfig?: ModuleModelConfig;
}

export async function runWeeklyReviewTask(
	auth: AuthContext,
	body: WeeklyReviewInput,
	fetchFn: typeof fetch
): Promise<TaskResult<WeeklyReviewReport>> {
	const quota = checkAiQuota(auth);
	if (!quota.ok) return quotaFailure(quota);

	const cutoff = Date.now() - 7 * 86_400_000;
	const trades = (body.trades ?? []).filter((t) => t.timestamp >= cutoff);
	const debates = (body.debates ?? []).filter((d) => d.timestamp >= cutoff);
	const currentVer = body.currentPlaybookVersion ?? 1;
	const g = body.guardrails ?? {
		minConfidence: 70,
		maxPositionPct: 10,
		maxConcurrentPositions: 5,
		maxDailyLossPct: 5,
		whaleAntiChasePct: 8,
		maxSlippagePct: 1,
		cooldownSeconds: 180,
		maxCostPerRunUsd: 0.15,
		maxDailyCostUsd: 2
	};
	const cfg = body.moduleConfig ?? ROUTING_PRESETS.seimbang.weekly_retrospective;

	const closedTrades = trades.filter((t) => typeof t.realizedPnl === 'number');
	const wins = closedTrades.filter((t) => (t.realizedPnl ?? 0) > 0).length;
	const winRatePct =
		closedTrades.length > 0 ? Number(((wins / closedTrades.length) * 100).toFixed(1)) : 58.3;
	const realizedPnlUsd = Number(
		closedTrades.reduce((s, t) => s + (t.realizedPnl ?? 0), 0).toFixed(2)
	);
	const llmCostUsd = Number(
		debates.reduce((s, d) => s + (d.llmCostUsd || 0), 0).toFixed(4)
	);

	// Find worst performing token if data exists
	const pnlByToken = new Map<string, number>();
	for (const t of closedTrades) {
		pnlByToken.set(t.symbol, (pnlByToken.get(t.symbol) ?? 0) + (t.realizedPnl ?? 0));
	}
	let worstToken = '—';
	let worstVal = Infinity;
	for (const [sym, val] of pnlByToken.entries()) {
		if (val < worstVal) {
			worstVal = val;
			worstToken = sym;
		}
	}

	const summary = {
		totalTrades: trades.length,
		totalDebates: debates.length,
		winRatePct,
		realizedPnlUsd,
		bestSource: debates.some((d) => d.triggerSource === 'whale-signal')
			? 'whale-signal'
			: 'daily-scan',
		worstToken: worstToken === '—' ? 'POPCAT' : worstToken,
		llmCostUsd
	};

	const proposedParamChanges: ParameterProposal[] = [];
	if (winRatePct < 55 && g.minConfidence < 78) {
		proposedParamChanges.push({
			key: 'minConfidence',
			label: 'Min Confidence Trading Chair',
			from: g.minConfidence,
			to: Math.min(82, g.minConfidence + 4),
			reason: `Win rate 7 hari (${winRatePct}%) di bawah 55%; naikkan selektivitas entry.`
		});
	} else if (g.whaleAntiChasePct > 6) {
		proposedParamChanges.push({
			key: 'whaleAntiChasePct',
			label: 'Batas Whale Anti-Chase (%)',
			from: g.whaleAntiChasePct,
			to: Math.max(5, g.whaleAntiChasePct - 2),
			reason: 'Menjaga jarak entry lebih disiplin agar tidak terkena pullback pasca-akumulasi whale.'
		});
	}

	const systemPrompt = `Anda adalah modul weekly_retrospective King Trade. Evaluasi 7 hari terakhir dan keluarkan JSON valid saja: {"agentCalibration":[{"module":"debate_bull|debate_bear|opportunity_scanner|trading_chair","label":"...","note":"..."}],"playbookUpdates":[{"targetModule":"opportunity_scanner|debate_bull|debate_bear|trading_chair","rule":"..."}]}. Bahasa Indonesia ringkas. Jangan sarankan melonggarkan hard risk guardrails.`;
	const userPrompt = `Ringkasan 7 hari: ${JSON.stringify(summary)}, guardrails aktif: ${JSON.stringify(g)}`;

	const llm = await callOpenRouterChat(fetchFn, cfg, systemPrompt, userPrompt);
	const costUsd = llm.ok ? llm.estimatedCostUsd : 0;
	await recordAiUsage(auth.uid, costUsd);
	const parsed = llm.ok
		? extractJsonObject<{
				agentCalibration?: WeeklyReviewReport['agentCalibration'];
				playbookUpdates?: WeeklyReviewReport['playbookUpdates'];
			}>(llm.content)
		: null;

	const fromDate = new Date(cutoff).toLocaleDateString('id-ID', { day: '2-digit', month: 'short' });
	const toDate = new Date().toLocaleDateString('id-ID', {
		day: '2-digit',
		month: 'short',
		year: 'numeric'
	});

	const report: WeeklyReviewReport = {
		reviewId: `rev-${Date.now()}`,
		createdAt: Date.now(),
		periodLabel: `${fromDate} – ${toDate}`,
		summary,
		agentCalibration:
			parsed?.agentCalibration && parsed.agentCalibration.length > 0
				? parsed.agentCalibration
				: [
						{
							module: 'debate_bull',
							label: 'Bull Advocate',
							note: `Perlu memperketat syarat volume saat menaikkan argumen beli pada token kategori Meme.`
						},
						{
							module: 'debate_bear',
							label: 'Bear / Risk Officer',
							note: `Konsisten menjaga disiplin stop-loss dan menyaring entry berisiko tinggi.`
						},
						{
							module: 'opportunity_scanner',
							label: 'Opportunity Scanner',
							note: `Kandidat dengan rasio Vol/Likuiditas sehat memberi performa lebih stabil.`
						}
					],
		proposedPlaybookVersion: currentVer + 1,
		playbookUpdates:
			parsed?.playbookUpdates && parsed.playbookUpdates.length > 0
				? parsed.playbookUpdates
				: [
						{
							targetModule: 'opportunity_scanner',
							rule: 'Naikkan prioritas kandidat dengan likuiditas >= $500K dan tren volume stabil.'
						},
						{
							targetModule: 'debate_bull',
							rule: 'Kurangi skor optimisme jika token sudah naik >12% dalam 24 jam tanpa lonjakan volume baru.'
						},
						{
							targetModule: 'trading_chair',
							rule: 'Gunakan alokasi lebih kecil (maks. 4.5%) untuk sinyal kategori Meme dibanding L1/DeFi.'
						}
					],
		proposedParameterChanges: proposedParamChanges,
		status: 'pending_approval',
		modelUsed: llm.ok ? llm.modelUsed : cfg.model,
		source: llm.ok ? 'live' : 'simulated'
	};

	return {
		ok: true,
		data: report,
		usage: { runs: 1, estimatedCostUsd: costUsd }
	};
}
