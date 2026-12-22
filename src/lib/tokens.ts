import type { SolanaToken } from './types';

function makeSparkline(basePrice: number, change24h: number, seed: number): number[] {
	const points: number[] = [];
	const steps = 24;
	const start = basePrice / (1 + change24h / 100);
	let s = seed;
	const rand = () => {
		s = (s * 16807) % 2147483647;
		return (s - 1) / 2147483646;
	};
	for (let i = 0; i < steps; i++) {
		const progress = i / (steps - 1);
		const trend = start + (basePrice - start) * progress;
		const wave = (rand() - 0.48) * basePrice * 0.032 * Math.sin(progress * Math.PI + 0.3);
		points.push(Math.max(basePrice * 0.5, trend + wave));
	}
	points[steps - 1] = basePrice;
	return points;
}

export const INITIAL_TOKENS: SolanaToken[] = [
	{
		symbol: 'SOL',
		name: 'Solana',
		mint: 'So11111111111111111111111111111111111111112',
		coingeckoId: 'solana',
		binanceSymbol: 'SOLUSDT',
		category: 'L1',
		accent: '#9945ff',
		decimals: 9,
		price: 184.62,
		prevPrice: 184.62,
		change24h: 4.82,
		high24h: 188.4,
		low24h: 175.15,
		volume24h: 4_120_000_000,
		liquidity: 682_000_000,
		marketCap: 91_400_000_000,
		sparkline: makeSparkline(184.62, 4.82, 11),
		lastDirection: 'flat'
	},
	{
		symbol: 'JUP',
		name: 'Jupiter',
		mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
		coingeckoId: 'jupiter-exchange-solana',
		binanceSymbol: 'JUPUSDT',
		category: 'DeFi',
		accent: '#14f195',
		decimals: 6,
		price: 0.942,
		prevPrice: 0.942,
		change24h: 6.18,
		high24h: 0.968,
		low24h: 0.879,
		volume24h: 218_500_000,
		liquidity: 94_200_000,
		marketCap: 1_580_000_000,
		sparkline: makeSparkline(0.942, 6.18, 29),
		lastDirection: 'flat'
	},
	{
		symbol: 'RAY',
		name: 'Raydium',
		mint: '4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R',
		coingeckoId: 'raydium',
		binanceSymbol: 'RAYUSDT',
		category: 'DeFi',
		accent: '#38bdf8',
		decimals: 6,
		price: 4.38,
		prevPrice: 4.38,
		change24h: -2.14,
		high24h: 4.56,
		low24h: 4.21,
		volume24h: 164_000_000,
		liquidity: 78_600_000,
		marketCap: 1_270_000_000,
		sparkline: makeSparkline(4.38, -2.14, 43),
		lastDirection: 'flat'
	},
	{
		symbol: 'WIF',
		name: 'dogwifhat',
		mint: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm',
		coingeckoId: 'dogwifcoin',
		binanceSymbol: 'WIFUSDT',
		category: 'Meme',
		accent: '#f59e0b',
		decimals: 6,
		price: 1.874,
		prevPrice: 1.874,
		change24h: 11.45,
		high24h: 1.94,
		low24h: 1.66,
		volume24h: 512_000_000,
		liquidity: 56_800_000,
		marketCap: 1_870_000_000,
		sparkline: makeSparkline(1.874, 11.45, 71),
		lastDirection: 'flat'
	},
	{
		symbol: 'BONK',
		name: 'Bonk',
		mint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
		coingeckoId: 'bonk',
		binanceSymbol: 'BONKUSDT',
		category: 'Meme',
		accent: '#fb923c',
		decimals: 5,
		price: 0.00002845,
		prevPrice: 0.00002845,
		change24h: 8.32,
		high24h: 0.0000296,
		low24h: 0.0000259,
		volume24h: 348_000_000,
		liquidity: 41_300_000,
		marketCap: 2_190_000_000,
		sparkline: makeSparkline(0.00002845, 8.32, 83),
		lastDirection: 'flat'
	},
	{
		symbol: 'JTO',
		name: 'Jito',
		mint: 'jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL',
		coingeckoId: 'jito-governance-token',
		binanceSymbol: 'JTOUSDT',
		category: 'DeFi',
		accent: '#a78bfa',
		decimals: 9,
		price: 2.915,
		prevPrice: 2.915,
		change24h: 3.12,
		high24h: 2.99,
		low24h: 2.78,
		volume24h: 72_400_000,
		liquidity: 34_800_000,
		marketCap: 890_000_000,
		sparkline: makeSparkline(2.915, 3.12, 97),
		lastDirection: 'flat'
	},
	{
		symbol: 'PYTH',
		name: 'Pyth Network',
		mint: 'HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3',
		coingeckoId: 'pyth-network',
		binanceSymbol: 'PYTHUSDT',
		category: 'Oracle',
		accent: '#c084fc',
		decimals: 6,
		price: 0.348,
		prevPrice: 0.348,
		change24h: -1.42,
		high24h: 0.362,
		low24h: 0.341,
		volume24h: 64_900_000,
		liquidity: 29_100_000,
		marketCap: 1_260_000_000,
		sparkline: makeSparkline(0.348, -1.42, 113),
		lastDirection: 'flat'
	},
	{
		symbol: 'ORCA',
		name: 'Orca',
		mint: 'orcaEKTdK7LKz57vaAYr9QeNsVEPfiu6QeMU1kektZE',
		coingeckoId: 'orca',
		binanceSymbol: 'ORCAUSDT',
		category: 'DeFi',
		accent: '#fbbf24',
		decimals: 6,
		price: 3.64,
		prevPrice: 3.64,
		change24h: 2.47,
		high24h: 3.79,
		low24h: 3.49,
		volume24h: 53_200_000,
		liquidity: 44_700_000,
		marketCap: 215_000_000,
		sparkline: makeSparkline(3.64, 2.47, 131),
		lastDirection: 'flat'
	},
	{
		symbol: 'POPCAT',
		name: 'Popcat',
		mint: '7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr',
		coingeckoId: 'popcat',
		category: 'Meme',
		accent: '#ec4899',
		decimals: 9,
		price: 0.812,
		prevPrice: 0.812,
		change24h: -4.26,
		high24h: 0.875,
		low24h: 0.785,
		volume24h: 129_000_000,
		liquidity: 22_900_000,
		marketCap: 796_000_000,
		sparkline: makeSparkline(0.812, -4.26, 151),
		lastDirection: 'flat'
	}
];

export const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
