<script lang="ts">
	import { store } from '#lib/store.svelte.ts';
	import { formatUsdc } from '#lib/market.ts';
	import { signedUsdc } from '#lib/trading/display.ts';

	let metrics = $derived(store.metrics);
	let unrealizedPct = $derived(
		metrics.openPositionsCostBasis > 0
			? (metrics.unrealizedPnl / metrics.openPositionsCostBasis) * 100
			: null
	);
</script>

<section class="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-5" aria-label="Portfolio summary">
	<div class="rounded-xl border border-slate-800/80 bg-[#0b1017] p-3.5">
		<div class="text-[10px] font-semibold tracking-wider text-slate-500 uppercase">Total Equity</div>
		<div class="mt-1.5 font-mono text-lg font-extrabold tabular-nums text-white">
			{formatUsdc(metrics.totalEquityUsdc)}
		</div>
		<div class="mt-0.5 text-[10px] text-slate-500">Net deposits {formatUsdc(metrics.netDeposits)}</div>
	</div>

	<div class="rounded-xl border border-slate-800/80 bg-[#0b1017] p-3.5">
		<div class="text-[10px] font-semibold tracking-wider text-slate-500 uppercase">Available USDC</div>
		<div class="mt-1.5 font-mono text-lg font-extrabold tabular-nums text-white">
			{formatUsdc(metrics.availableUsdc)}
		</div>
		<div class="mt-0.5 text-[10px] text-slate-500">
			Locked in buy orders {formatUsdc(metrics.lockedUsdc)}
		</div>
	</div>

	<div class="rounded-xl border border-slate-800/80 bg-[#0b1017] p-3.5">
		<div class="text-[10px] font-semibold tracking-wider text-slate-500 uppercase">Open Positions</div>
		<div class="mt-1.5 font-mono text-lg font-extrabold tabular-nums text-white">
			{formatUsdc(metrics.openPositionsValue)}
		</div>
		<div class="mt-0.5 text-[10px] text-slate-500">
			{store.positions.length} open position{store.positions.length === 1 ? '' : 's'}
		</div>
	</div>

	<div class="rounded-xl border border-slate-800/80 bg-[#0b1017] p-3.5">
		<div class="text-[10px] font-semibold tracking-wider text-slate-500 uppercase">Unrealized PnL</div>
		<div
			class="mt-1.5 font-mono text-lg font-extrabold tabular-nums {metrics.unrealizedPnl > 0
				? 'text-emerald-300'
				: metrics.unrealizedPnl < 0
					? 'text-rose-300'
					: 'text-white'}"
		>
			{signedUsdc(metrics.unrealizedPnl)}
		</div>
		<div class="mt-0.5 text-[10px] text-slate-500">
			{unrealizedPct === null ? '—' : `${unrealizedPct >= 0 ? '+' : ''}${unrealizedPct.toFixed(2)}%`} on cost basis
		</div>
	</div>

	<div class="rounded-xl border border-slate-800/80 bg-[#0b1017] p-3.5">
		<div class="text-[10px] font-semibold tracking-wider text-slate-500 uppercase">Realized PnL</div>
		<div
			class="mt-1.5 font-mono text-lg font-extrabold tabular-nums {metrics.realizedPnl > 0
				? 'text-emerald-300'
				: metrics.realizedPnl < 0
					? 'text-rose-300'
					: 'text-white'}"
		>
			{signedUsdc(metrics.realizedPnl)}
		</div>
		<div class="mt-0.5 text-[10px] text-slate-500">
			{metrics.closedPositionsCount} closed position{metrics.closedPositionsCount === 1 ? '' : 's'}
		</div>
	</div>

	<div class="rounded-xl border border-emerald-500/20 bg-[#0b1017] p-3.5">
		<div class="text-[10px] font-semibold tracking-wider text-emerald-300/70 uppercase">Net Performance</div>
		<div
			class="mt-1.5 font-mono text-lg font-extrabold tabular-nums {metrics.netPerformance > 0
				? 'text-emerald-300'
				: metrics.netPerformance < 0
					? 'text-rose-300'
					: 'text-white'}"
		>
			{signedUsdc(metrics.netPerformance)}
		</div>
		<div class="mt-0.5 text-[10px] text-slate-500">Equity − net deposits</div>
	</div>

	<div class="rounded-xl border border-slate-800/80 bg-[#0b1017] p-3.5">
		<div class="text-[10px] font-semibold tracking-wider text-slate-500 uppercase">Return %</div>
		<div
			class="mt-1.5 font-mono text-lg font-extrabold tabular-nums {metrics.returnPct === null
				? 'text-slate-400'
				: metrics.returnPct > 0
					? 'text-emerald-300'
					: metrics.returnPct < 0
						? 'text-rose-300'
						: 'text-white'}"
		>
			{metrics.returnPct === null
				? '—'
				: `${metrics.returnPct >= 0 ? '+' : ''}${metrics.returnPct.toFixed(2)}%`}
		</div>
		<div class="mt-0.5 text-[10px] text-slate-500">On net deposits</div>
	</div>

	<div class="rounded-xl border border-slate-800/80 bg-[#0b1017] p-3.5">
		<div class="text-[10px] font-semibold tracking-wider text-slate-500 uppercase">Win Rate</div>
		<div class="mt-1.5 font-mono text-lg font-extrabold tabular-nums text-white">
			{metrics.winRatePct === null ? '—' : `${metrics.winRatePct.toFixed(1)}%`}
		</div>
		<div class="mt-0.5 text-[10px] text-slate-500">
			{metrics.winningPositionsCount}W / {metrics.losingPositionsCount}L
		</div>
	</div>

	<div class="rounded-xl border border-slate-800/80 bg-[#0b1017] p-3.5">
		<div class="text-[10px] font-semibold tracking-wider text-slate-500 uppercase">Profit Factor</div>
		<div class="mt-1.5 font-mono text-lg font-extrabold tabular-nums text-white">
			{metrics.profitFactor === null ? '—' : metrics.profitFactor.toFixed(2)}
		</div>
		<div class="mt-0.5 text-[10px] text-slate-500">Wins ÷ losses</div>
	</div>

	<div class="rounded-xl border border-slate-800/80 bg-[#0b1017] p-3.5">
		<div class="text-[10px] font-semibold tracking-wider text-slate-500 uppercase">Avg Rating</div>
		<div class="mt-1.5 font-mono text-lg font-extrabold tabular-nums text-amber-300">
			{metrics.averageRating === null ? '—' : metrics.averageRating.toFixed(1)}
		</div>
		<div class="mt-0.5 text-[10px] text-slate-500">
			{metrics.ratedPositionsCount} rated position{metrics.ratedPositionsCount === 1 ? '' : 's'}
		</div>
	</div>
</section>
