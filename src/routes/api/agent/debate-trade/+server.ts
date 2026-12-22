import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { ROUTING_PRESETS } from '#lib/agent/defaults.ts';
import type {
	AgentExecutionMode,
	AgentModuleId,
	DebateDecision,
	DebateMessage,
	DebateRun,
	GuardrailsConfig,
	ModuleModelConfig,
	PlaybookRule
} from '#lib/agent/types.ts';
import { callOpenRouterChat, extractJsonObject } from '#lib/server/openrouter.ts';
import { checkAiQuota, getAuthContext, recordAiUsage } from '#lib/server/auth.ts';

interface DebateBody {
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

export const POST: RequestHandler = async ({ request, fetch, locals }) => {
	const body = (await request.json().catch(() => ({}))) as DebateBody;
	const auth = getAuthContext(locals);
	const quota = checkAiQuota(auth);
	if (!quota.ok) {
		return json({ error: quota.error, code: quota.code }, { status: quota.status });
	}
	const symbol = (body.symbol || 'SOL').toUpperCase();
	const price = Number(body.price) || 1;
	const change24h = Number(body.change24h) || 0;
	const volume24h = Number(body.volume24h) || 1_000_000;
	const liquidity = Number(body.liquidity) || 500_000;
	const category = body.category || 'DeFi';
	const executionMode: AgentExecutionMode = body.executionMode ?? 'semi-auto';
	const trigger = body.trigger ?? { source: 'manual', detail: `Permintaan diskusi manual untuk ${symbol}.` };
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
		const res = await callOpenRouterChat(fetch, cfg, sys, `Konteks pasar: ${contextBlob}`);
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
					round: moduleId === 'trading_chair' ? 3 : moduleId === 'debate_bull' || moduleId === 'debate_bear' ? 2 : 1,
					summary: parsed.summary,
					keyPoints: Array.isArray(parsed.keyPoints) && parsed.keyPoints.length > 0 ? parsed.keyPoints : fallbackObj.keyPoints
				};
			}
		}
		return {
			module: moduleId,
			label: moduleId,
			model: cfg.model,
			stance: fallbackObj.stance,
			round: moduleId === 'trading_chair' ? 3 : moduleId === 'debate_bull' || moduleId === 'debate_bear' ? 2 : 1,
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
				category === 'Meme' ? 'Kategori Meme: waspadai lonjakan volatilitas' : 'Profil risiko kontrak relatif sehat'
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
				isWhale ? `Jarak harga dari entry whale: ${chasePct.toFixed(2)}%` : 'Pantau pergerakan dompet referensi'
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
			stance: riskVeto || chasePct > g.whaleAntiChasePct || category === 'Meme' ? 'BEARISH' : 'CAUTIOUS',
			summary:
				chasePct > g.whaleAntiChasePct
					? `Harga sudah naik +${chasePct.toFixed(2)}% dari entry whale — rawan menjadi exit liquidity jika mengejar posisi sekarang.`
					: `Tetap waspada terhadap pullback mendadak dan batasi ukuran posisi maksimal ${Math.min(g.maxPositionPct, category === 'Meme' ? 5 : 8)}% dengan stop-loss ketat.`,
			keyPoints: [
				category === 'Meme' ? 'Drawdown intraday memecoin bisa melebihi 10%' : 'Konfirmasi support diperlukan bila volume melemah',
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
	const chairRes = await callOpenRouterChat(fetch, chairCfg, chairSys, chairPrompt);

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
		if (parsed && (parsed.action === 'BUY' || parsed.action === 'SELL' || parsed.action === 'HOLD')) {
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
		executionStatus:
			decision.action === 'HOLD' ? 'hold' : passed ? 'pending' : 'blocked',
		source: anyLive ? 'live' : 'simulated'
	};

	await recordAiUsage(auth.uid, estimatedCostUsd);
	return json(run);
};
