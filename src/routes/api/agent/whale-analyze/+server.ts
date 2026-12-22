import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { ROUTING_PRESETS } from '#lib/agent/defaults.ts';
import type {
	AgentStance,
	ModuleModelConfig,
	PlaybookRule,
	WhaleSignal
} from '#lib/agent/types.ts';
import { callOpenRouterChat, extractJsonObject } from '#lib/server/openrouter.ts';
import { checkAiQuota, getAuthContext, recordAiUsage } from '#lib/server/auth.ts';

interface WhaleAnalyzeBody {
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

const VALID_STANCES: AgentStance[] = ['BULLISH', 'BEARISH', 'CAUTIOUS', 'NEUTRAL'];

export const POST: RequestHandler = async ({ request, fetch, locals }) => {
	const auth = getAuthContext(locals);
	const body = (await request.json().catch(() => ({}))) as WhaleAnalyzeBody;
	const signal = body.signal;
	if (
		!signal ||
		typeof signal.symbol !== 'string' ||
		(signal.side !== 'buy' && signal.side !== 'sell') ||
		!Number.isFinite(Number(signal.usdValue))
	) {
		return json({ error: 'Data sinyal trading whale tidak valid.' }, { status: 400 });
	}

	const quota = checkAiQuota(auth);
	if (!quota.ok) {
		return json({ error: quota.error, code: quota.code }, { status: quota.status });
	}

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

	const llm = await callOpenRouterChat(fetch, cfg, systemPrompt, userPrompt);
	await recordAiUsage(auth.uid, llm.ok ? llm.estimatedCostUsd : 0);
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
					market.liquidity ? `Likuiditas token $${Math.round(Number(market.liquidity)).toLocaleString('en-US')}` : 'Wajib cek risiko kontrak & anti-chase sebelum entry'
				]
			: [
					`Distribusi ${symbol} senilai $${usdValue.toLocaleString('en-US')} oleh wallet WR ${winRatePct}%`,
					'Evaluasi ulang tesis posisi & disiplin stop-loss'
				];

	const stance = parsed?.stance && VALID_STANCES.includes(parsed.stance) ? parsed.stance : fallbackStance;
	const summary = parsed?.summary?.trim() || fallbackSummary;
	const keyPoints =
		Array.isArray(parsed?.keyPoints) && parsed.keyPoints.length > 0
			? parsed.keyPoints.filter((point) => typeof point === 'string' && point.trim()).slice(0, 5)
			: fallbackKeyPoints;

	return json({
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
	});
};
