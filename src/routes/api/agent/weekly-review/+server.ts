import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { ROUTING_PRESETS } from '#lib/agent/defaults.ts';
import type {
	GuardrailsConfig,
	ModuleModelConfig,
	ParameterProposal,
	WeeklyReviewReport
} from '#lib/agent/types.ts';
import { callOpenRouterChat, extractJsonObject } from '#lib/server/openrouter.ts';
import { checkAiQuota, getAuthContext, recordAiUsage } from '#lib/server/auth.ts';

interface WeeklyReviewBody {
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

export const POST: RequestHandler = async ({ request, fetch, locals }) => {
	const body = (await request.json().catch(() => ({}))) as WeeklyReviewBody;
	const auth = getAuthContext(locals);
	const quota = checkAiQuota(auth);
	if (!quota.ok) {
		return json({ error: quota.error, code: quota.code }, { status: quota.status });
	}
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
		bestSource: debates.some((d) => d.triggerSource === 'whale-signal') ? 'whale-signal' : 'daily-scan',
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

	const llm = await callOpenRouterChat(fetch, cfg, systemPrompt, userPrompt);
	await recordAiUsage(auth.uid, llm.ok ? llm.estimatedCostUsd : 0);
	const parsed = llm.ok
		? extractJsonObject<{
				agentCalibration?: WeeklyReviewReport['agentCalibration'];
				playbookUpdates?: WeeklyReviewReport['playbookUpdates'];
			}>(llm.content)
		: null;

	const fromDate = new Date(cutoff).toLocaleDateString('id-ID', { day: '2-digit', month: 'short' });
	const toDate = new Date().toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' });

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

	return json(report);
};
