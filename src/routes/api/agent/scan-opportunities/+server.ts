import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { ROUTING_PRESETS } from '#lib/agent/defaults.ts';
import type { ModuleModelConfig, OpportunityCandidate, PlaybookRule } from '#lib/agent/types.ts';
import { callOpenRouterChat, extractJsonObject } from '#lib/server/openrouter.ts';
import { checkAiQuota, getAuthContext, recordAiUsage } from '#lib/server/auth.ts';

interface ScanBody {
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

export const POST: RequestHandler = async ({ request, fetch, locals }) => {
	const body = (await request.json().catch(() => ({}))) as ScanBody;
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
			const scoreA = a.volume24h / Math.max(a.liquidity, 1) * 8 + a.change24h * 1.6;
			const scoreB = b.volume24h / Math.max(b.liquidity, 1) * 8 + b.change24h * 1.6;
			return scoreB - scoreA;
		})
		.slice(0, 6);

	if (preFiltered.length === 0) {
		return json({ candidates: [], source: 'simulated', modelUsed: cfg.model });
	}

	const auth = getAuthContext(locals);
	const quota = checkAiQuota(auth);
	if (!quota.ok) {
		return json({ error: quota.error, code: quota.code }, { status: quota.status });
	}

	const systemPrompt = `Anda adalah modul opportunity_scanner King Trade untuk ekosistem Solana. Kembalikan JSON valid saja tanpa markdown: {"candidates":[{"symbol":"SOL","score":0-100,"catalyst":"...","riskNote":"..."}]}. Gunakan Bahasa Indonesia singkat dan tajam.${rulesText ? `\nPlaybook aktif:\n${rulesText}` : ''}`;
	const userPrompt = `Pilih 4 peluang trading terbaik dari data pasar Solana berikut:\n${JSON.stringify(preFiltered)}`;

	const llm = await callOpenRouterChat(fetch, cfg, systemPrompt, userPrompt);
	await recordAiUsage(auth.uid, llm.ok ? llm.estimatedCostUsd : 0);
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
				return json({
					candidates,
					source: 'live',
					modelUsed: llm.modelUsed,
					usage: { totalTokens: llm.tokens, estimatedCostUsd: llm.estimatedCostUsd }
				});
			}
		}
	}

	// Deterministic simulated scoring
	const now = Date.now();
	const candidates: OpportunityCandidate[] = preFiltered.slice(0, 4).map((t, idx) => {
		const volLiqRatio = t.volume24h / Math.max(t.liquidity, 1);
		const momentumBonus = t.change24h > 0 ? Math.min(18, t.change24h * 1.4) : Math.max(-8, t.change24h * 0.8);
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

	return json({
		candidates,
		source: 'simulated',
		modelUsed: cfg.model,
		usage: { totalTokens: 0, estimatedCostUsd: 0 }
	});
};
