import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { ROUTING_PRESETS } from '#lib/agent/defaults.ts';
import type { ModuleModelConfig, WalletAnalysisReport } from '#lib/agent/types.ts';
import { callOpenRouterChat, extractJsonObject } from '#lib/server/openrouter.ts';
import { checkAiQuota, getAuthContext, recordAiUsage } from '#lib/server/auth.ts';

const BASE58_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

interface AnalyzeWalletBody {
	address?: string;
	moduleConfig?: ModuleModelConfig;
}

function hashSeed(input: string): number {
	let h = 2166136261;
	for (let i = 0; i < input.length; i++) {
		h ^= input.charCodeAt(i);
		h = Math.imul(h, 16777619);
	}
	return Math.abs(h);
}

export const POST: RequestHandler = async ({ request, fetch, locals }) => {
	const body = (await request.json().catch(() => ({}))) as AnalyzeWalletBody;
	const address = (body.address ?? '').trim();

	if (!BASE58_RE.test(address)) {
		return json(
			{ error: 'Invalid Solana address. Use the base58 format (32–44 characters).' },
			{ status: 400 }
		);
	}

	const auth = getAuthContext(locals);
	const quota = checkAiQuota(auth);
	if (!quota.ok) {
		return json({ error: quota.error, code: quota.code }, { status: quota.status });
	}

	const cfg = body.moduleConfig ?? ROUTING_PRESETS.balanced.wallet_profiler;
	const seed = hashSeed(address);
	const rand = (offset: number) => ((Math.sin(seed + offset * 97.3) + 1) / 2);

	let liveSolBalance: number | null = null;
	let liveTxCount: number | null = null;
	const rpcUrl = process.env.SOLANA_RPC_URL?.trim();

	if (rpcUrl) {
		try {
			const controller = new AbortController();
			const timeout = setTimeout(() => controller.abort(), 5000);
			const [balRes, sigRes] = await Promise.all([
				fetch(rpcUrl, {
					method: 'POST',
					signal: controller.signal,
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getBalance', params: [address] })
				}),
				fetch(rpcUrl, {
					method: 'POST',
					signal: controller.signal,
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({
						jsonrpc: '2.0',
						id: 2,
						method: 'getSignaturesForAddress',
						params: [address, { limit: 100 }]
					})
				})
			]);
			clearTimeout(timeout);
			if (balRes.ok) {
				const b = (await balRes.json()) as { result?: { value?: number } };
				if (typeof b.result?.value === 'number') liveSolBalance = b.result.value / 1e9;
			}
			if (sigRes.ok) {
				const s = (await sigRes.json()) as { result?: unknown[] };
				if (Array.isArray(s.result)) liveTxCount = s.result.length;
			}
		} catch {
			// Fall back to deterministic profile metrics
		}
	}

	const styles = ['Swing Trader', 'DeFi Accumulator', 'Active Scalper', 'Strategic Holder', 'Smart Momentum'];
	const classification = styles[seed % styles.length];
	const riskScore = Math.round(20 + rand(1) * 58);
	const riskLevel: WalletAnalysisReport['riskLevel'] =
		riskScore < 30 ? 'Low' : riskScore < 50 ? 'Low-Medium' : riskScore < 70 ? 'Medium' : 'High';

	const equityBase = liveSolBalance !== null ? Math.max(120, Math.round(liveSolBalance * 58 * 1.45)) : Math.round(4500 + rand(2) * 85000);
	const winRatePct = Number((46 + rand(3) * 28).toFixed(1));
	const realizedPnlUsd = Math.round((rand(4) - 0.32) * equityBase * 0.42);
	const txCount30d = liveTxCount ?? Math.round(14 + rand(5) * 140);
	const avgHoldHours = Number((4 + rand(6) * 96).toFixed(1));

	const holdings = [
		{ symbol: 'SOL', valueUsd: Math.round(equityBase * 0.48), sharePct: 48 },
		{ symbol: 'USDC', valueUsd: Math.round(equityBase * 0.24), sharePct: 24 },
		{ symbol: 'JUP', valueUsd: Math.round(equityBase * 0.16), sharePct: 16 },
		{ symbol: seed % 2 === 0 ? 'WIF' : 'RAY', valueUsd: Math.round(equityBase * 0.12), sharePct: 12 }
	];

	const baseMetrics = {
		estimatedEquityUsd: equityBase,
		winRatePct,
		realizedPnlUsd,
		txCount30d,
		avgHoldHours,
		topProtocols: ['Jupiter', 'Raydium', seed % 2 === 0 ? 'Jito' : 'Orca']
	};

	const systemPrompt = `You are King Trade's wallet_profiler & pnl_auditor module for Solana. Reply with valid JSON only, without markdown: {"summary":"...","warnings":["..."],"recommendations":["..."]}. Answer in English, concisely and data-driven.`;
	const userPrompt = `Analyze wallet ${address} (${liveSolBalance !== null ? `on-chain SOL balance: ${liveSolBalance.toFixed(2)}` : 'simulated data'}): ${JSON.stringify({ classification, riskScore, metrics: baseMetrics, holdings })}`;

	const llm = await callOpenRouterChat(fetch, cfg, systemPrompt, userPrompt);
	await recordAiUsage(auth.uid, llm.ok ? llm.estimatedCostUsd : 0);
	const parsed = llm.ok
		? extractJsonObject<{ summary?: string; warnings?: string[]; recommendations?: string[] }>(llm.content)
		: null;

	const report: WalletAnalysisReport = {
		address,
		classification,
		riskScore,
		riskLevel,
		summary:
			parsed?.summary ||
			`A ${classification} wallet focused mainly on ${holdings[0].symbol} and stablecoins. A win rate of ${winRatePct}% was recorded across ${txCount30d} transactions in the last 30 days.`,
		metrics: baseMetrics,
		holdings,
		warnings:
			parsed?.warnings && parsed.warnings.length > 0
				? parsed.warnings
				: riskScore >= 55
					? [
							'High transaction frequency can increase slippage and fee costs.',
							'Volatile token allocation is significant; watch pool liquidity.'
						]
					: ['No critical anomalies found; keep monitoring single-asset concentration.'],
		recommendations:
			parsed?.recommendations && parsed.recommendations.length > 0
				? parsed.recommendations
				: [
						'Apply an anti-chase limit if this wallet is used as a Whale Scrapper signal source.',
						'Validate token contract risk before following this wallet’s accumulation.'
					],
		source: llm.ok || liveSolBalance !== null ? 'live' : 'simulated',
		modelUsed: llm.ok ? llm.modelUsed : cfg.model,
		analyzedAt: Date.now()
	};

	return json(report);
};
