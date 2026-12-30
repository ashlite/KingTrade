<script lang="ts">
	import { onMount, onDestroy } from 'svelte';
	import {
		ColorType,
		CrosshairMode,
		LineSeries,
		createChart,
		createSeriesMarkers,
		type IChartApi,
		type ISeriesApi,
		type SeriesMarker,
		type Time,
		type UTCTimestamp
	} from 'lightweight-charts';
	import { store } from '#lib/store.svelte.ts';
	import { formatUsdc } from '#lib/market.ts';
	import { signedUsdc } from '#lib/trading/display.ts';
	import { buildEquitySeries, type EquityRange } from '#lib/trading/metrics.ts';

	const ranges: Array<{ key: EquityRange; label: string }> = [
		{ key: '24h', label: '24H' },
		{ key: '7d', label: '7D' },
		{ key: '30d', label: '30D' },
		{ key: 'all', label: 'ALL' }
	];

	let range = $state<EquityRange>('7d');
	let chartContainer = $state<HTMLDivElement>();
	let chart: IChartApi | null = null;
	let equitySeries: ISeriesApi<'Line'> | null = null;
	let performanceSeries: ISeriesApi<'Line'> | null = null;
	let markersPlugin: { setMarkers: (markers: SeriesMarker<Time>[]) => void } | null = null;
	let resizeObserver: ResizeObserver | null = null;
	let chartReady = $state(false);

	let series = $derived(
		buildEquitySeries(
			{ equityHistory: store.equityHistory, cashMoves: store.cashMoves },
			{ range, now: Date.now() }
		)
	);
	let hasData = $derived(series.points.length > 0);

	function buildChart() {
		if (!chartContainer) return;
		chart = createChart(chartContainer, {
			layout: {
				background: { type: ColorType.Solid, color: '#070b11' },
				textColor: '#64748b',
				fontFamily: "'JetBrains Mono', monospace",
				fontSize: 11
			},
			grid: {
				vertLines: { color: 'rgba(30, 41, 59, 0.35)' },
				horzLines: { color: 'rgba(30, 41, 59, 0.35)' }
			},
			crosshair: {
				mode: CrosshairMode.Normal,
				vertLine: { color: 'rgba(148, 163, 184, 0.35)', labelBackgroundColor: '#1e293b' },
				horzLine: { color: 'rgba(148, 163, 184, 0.35)', labelBackgroundColor: '#1e293b' }
			},
			rightPriceScale: {
				borderColor: 'rgba(30, 41, 59, 0.7)',
				scaleMargins: { top: 0.12, bottom: 0.12 }
			},
			timeScale: {
				borderColor: 'rgba(30, 41, 59, 0.7)',
				timeVisible: true,
				secondsVisible: false
			},
			width: chartContainer.clientWidth || 600,
			height: chartContainer.clientHeight || 300
		});

		equitySeries = chart.addSeries(LineSeries, {
			color: '#38bdf8',
			lineWidth: 2,
			priceLineVisible: false,
			priceFormat: { type: 'price', precision: 2, minMove: 0.01 }
		});
		performanceSeries = chart.addSeries(LineSeries, {
			color: '#34d399',
			lineWidth: 2,
			priceLineVisible: false,
			priceFormat: { type: 'price', precision: 2, minMove: 0.01 }
		});

		resizeObserver = new ResizeObserver((entries) => {
			if (!chart) return;
			for (const entry of entries) {
				chart.applyOptions({
					width: Math.max(200, entry.contentRect.width),
					height: Math.max(220, entry.contentRect.height)
				});
			}
		});
		resizeObserver.observe(chartContainer);
	}

	function updateChart() {
		if (!chartReady || !chart || !equitySeries || !performanceSeries) return;
		const equityBySecond = new Map<number, number>();
		const performanceBySecond = new Map<number, number>();
		for (const point of series.points) {
			const seconds = Math.floor(point.t / 1000);
			equityBySecond.set(seconds, point.equity);
			performanceBySecond.set(seconds, point.performance);
		}
		const times = [...equityBySecond.keys()].sort((a, b) => a - b);
		equitySeries.setData(
			times.map((seconds) => ({ time: seconds as UTCTimestamp, value: equityBySecond.get(seconds) ?? 0 }))
		);
		performanceSeries.setData(
			times.map((seconds) => ({
				time: seconds as UTCTimestamp,
				value: performanceBySecond.get(seconds) ?? 0
			}))
		);

		const markers: SeriesMarker<Time>[] = [];
		if (times.length > 0) {
			for (const move of series.markers) {
				const target = Math.floor(move.timestamp / 1000);
				let nearest = times[0];
				let nearestDiff = Math.abs(nearest - target);
				for (const seconds of times) {
					const diff = Math.abs(seconds - target);
					if (diff < nearestDiff) {
						nearest = seconds;
						nearestDiff = diff;
					}
				}
				markers.push({
					time: nearest as UTCTimestamp,
					position: move.type === 'deposit' ? 'belowBar' : 'aboveBar',
					color: move.type === 'deposit' ? '#34d399' : '#fb7185',
					shape: move.type === 'deposit' ? 'arrowUp' : 'arrowDown',
					text: `${move.type === 'deposit' ? '+' : '-'}${formatUsdc(move.amountUsdc)}`
				});
			}
		}
		if (!markersPlugin) {
			markersPlugin = createSeriesMarkers(equitySeries, markers);
		} else {
			markersPlugin.setMarkers(markers);
		}
		chart.timeScale().fitContent();
	}

	$effect(() => {
		if (!chartReady) return;
		// Re-run when the range or any stored history/cash move changes.
		void series;
		updateChart();
	});

	onMount(() => {
		buildChart();
		chartReady = true;
	});

	onDestroy(() => {
		resizeObserver?.disconnect();
		chart?.remove();
		chart = null;
	});
</script>

<section class="rounded-2xl border border-slate-800/80 bg-[#0b1017] p-4">
	<div class="mb-3 flex flex-wrap items-start justify-between gap-2">
		<div>
			<h2 class="text-sm font-bold text-white">Equity &amp; Performance</h2>
			<p class="mt-0.5 text-[11px] text-slate-400">
				Deposits and withdrawals move equity, never performance. Markers show cash movements.
			</p>
		</div>
		<div class="flex items-center gap-1 rounded-lg border border-slate-800 bg-[#06090e] p-0.5" role="group" aria-label="Chart range">
			{#each ranges as item (item.key)}
				<button
					type="button"
					onclick={() => (range = item.key)}
					aria-pressed={range === item.key}
					class="cursor-pointer rounded-md px-2.5 py-1 font-mono text-[10px] font-bold transition {range === item.key
						? 'bg-slate-800 text-white'
						: 'text-slate-400 hover:text-slate-200'}"
				>
					{item.label}
				</button>
			{/each}
		</div>
	</div>

	<div class="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[10px]">
		<span class="flex items-center gap-1.5 text-sky-300">
			<span class="h-1.5 w-1.5 rounded-full bg-sky-400"></span>
			Equity {formatUsdc(store.metrics.totalEquityUsdc)}
		</span>
		<span class="flex items-center gap-1.5 text-emerald-300">
			<span class="h-1.5 w-1.5 rounded-full bg-emerald-400"></span>
			Performance {signedUsdc(store.metrics.netPerformance)}
		</span>
		<span class="text-slate-500">·</span>
		<span class="text-slate-500">1 point per hour (daily after 30 days)</span>
	</div>

	<div class="relative h-[280px] overflow-hidden rounded-xl border border-slate-800/70 bg-[#070b11] sm:h-[320px]">
		{#if !hasData}
			<div class="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-1 px-4 text-center">
				<span class="text-xs font-semibold text-slate-300">No equity history in this range yet</span>
				<span class="max-w-sm text-[11px] text-slate-500">
					Snapshots are recorded on each hourly price sync, every fill and every deposit or withdrawal.
				</span>
			</div>
		{/if}
		<div bind:this={chartContainer} class="h-full w-full"></div>
	</div>
</section>
