<script lang="ts">
	import { onMount, onDestroy, untrack } from 'svelte';
	import {
		createChart,
		CandlestickSeries,
		HistogramSeries,
		LineSeries,
		ColorType,
		CrosshairMode,
		type IChartApi,
		type ISeriesApi,
		type UTCTimestamp
	} from 'lightweight-charts';
	import { store } from '#lib/store.svelte.ts';
	import { apiFetch } from '#lib/api.ts';
	import { computeSMA, formatPrice, formatQty, getPriceDecimals, getTimeframeSeconds } from '#lib/market.ts';
	import type { CandlePoint, Timeframe } from '#lib/types.ts';

	const timeframes: Array<{ key: Timeframe; label: string }> = [
		{ key: '1m', label: '1m' },
		{ key: '5m', label: '5m' },
		{ key: '15m', label: '15m' },
		{ key: '1h', label: '1H' },
		{ key: '4h', label: '4H' },
		{ key: '1d', label: '1D' }
	];

	let chartContainer: HTMLDivElement | undefined = $state();
	let chart: IChartApi | null = null;
	let candleSeries: ISeriesApi<'Candlestick'> | null = null;
	let volumeSeries: ISeriesApi<'Histogram'> | null = null;
	let ma7Series: ISeriesApi<'Line'> | null = null;
	let ma25Series: ISeriesApi<'Line'> | null = null;
	let resizeObserver: ResizeObserver | null = null;

	// Non-reactive internal candle buffer avoids Svelte 5 proxy overhead & $effect loops
	let rawCandles: CandlePoint[] = [];
	let chartReady = $state(false);
	let loading = $state(true);
	let chartSource = $state<'live' | 'simulated'>('simulated');
	let showMA = $state(true);
	let hoverCandle = $state<CandlePoint | null>(null);
	let latestCandle = $state<CandlePoint | null>(null);
	let lastLoadedKey = '';
	let lastLoadedPrice = 0;

	let displayCandle = $derived(hoverCandle ?? latestCandle);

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
				vertLine: {
					color: 'rgba(148, 163, 184, 0.35)',
					labelBackgroundColor: '#1e293b'
				},
				horzLine: {
					color: 'rgba(148, 163, 184, 0.35)',
					labelBackgroundColor: '#1e293b'
				}
			},
			rightPriceScale: {
				borderColor: 'rgba(30, 41, 59, 0.7)',
				scaleMargins: { top: 0.08, bottom: 0.24 }
			},
			timeScale: {
				borderColor: 'rgba(30, 41, 59, 0.7)',
				timeVisible: true,
				secondsVisible: false
			},
			width: chartContainer.clientWidth,
			height: chartContainer.clientHeight
		});

		candleSeries = chart.addSeries(CandlestickSeries, {
			upColor: '#10b981',
			downColor: '#f43f5e',
			borderUpColor: '#10b981',
			borderDownColor: '#f43f5e',
			wickUpColor: '#10b981',
			wickDownColor: '#f43f5e'
		});

		volumeSeries = chart.addSeries(HistogramSeries, {
			priceFormat: { type: 'volume' },
			priceScaleId: 'volume'
		});

		chart.priceScale('volume').applyOptions({
			scaleMargins: { top: 0.8, bottom: 0 }
		});

		ma7Series = chart.addSeries(LineSeries, {
			color: '#38bdf8',
			lineWidth: 1,
			crosshairMarkerVisible: false,
			lastValueVisible: false,
			priceLineVisible: false
		});

		ma25Series = chart.addSeries(LineSeries, {
			color: '#a855f7',
			lineWidth: 1,
			crosshairMarkerVisible: false,
			lastValueVisible: false,
			priceLineVisible: false
		});

		chart.subscribeCrosshairMove((param) => {
			if (!param.time || !candleSeries) {
				hoverCandle = null;
				return;
			}
			const t = Number(param.time);
			const match = rawCandles.find((c) => c.time === t);
			hoverCandle = match ?? null;
		});

		resizeObserver = new ResizeObserver((entries) => {
			if (!chart) return;
			for (const entry of entries) {
				chart.applyOptions({
					width: Math.max(100, entry.contentRect.width),
					height: Math.max(180, entry.contentRect.height)
				});
			}
		});
		resizeObserver.observe(chartContainer);
	}

	function applyDataToChart(data: CandlePoint[]) {
		if (!candleSeries || !volumeSeries || !ma7Series || !ma25Series || data.length === 0) return;

		const lastClose = data[data.length - 1].close;
		const precision = getPriceDecimals(lastClose);
		const minMove = Math.pow(10, -precision);

		candleSeries.applyOptions({
			priceFormat: { type: 'price', precision, minMove }
		});

		candleSeries.setData(
			data.map((c) => ({
				time: c.time as UTCTimestamp,
				open: c.open,
				high: c.high,
				low: c.low,
				close: c.close
			}))
		);

		volumeSeries.setData(
			data.map((c) => ({
				time: c.time as UTCTimestamp,
				value: c.volume,
				color: c.close >= c.open ? 'rgba(16, 185, 129, 0.28)' : 'rgba(244, 63, 94, 0.28)'
			}))
		);

		updateMASeries(data);
		chart?.timeScale().fitContent();
	}

	function updateMASeries(data: CandlePoint[]) {
		if (!ma7Series || !ma25Series) return;
		if (!showMA) {
			ma7Series.setData([]);
			ma25Series.setData([]);
			return;
		}
		ma7Series.setData(
			computeSMA(data, 7).map((p) => ({ time: p.time as UTCTimestamp, value: p.value }))
		);
		ma25Series.setData(
			computeSMA(data, 25).map((p) => ({ time: p.time as UTCTimestamp, value: p.value }))
		);
	}

	async function loadCandles(mint: string, symbol: string, tf: Timeframe, refPrice: number) {
		loading = true;
		try {
			const res = await apiFetch(
				`/api/candles?mint=${encodeURIComponent(mint)}&symbol=${encodeURIComponent(symbol)}&tf=${tf}&price=${refPrice}`
			);
			if (!res.ok) throw new Error('Candle fetch error');
			const payload = (await res.json()) as {
				source: 'live' | 'simulated';
				candles: CandlePoint[];
			};
			if (mint === store.selectedMint && tf === store.timeframe) {
				rawCandles = payload.candles;
				latestCandle = payload.candles[payload.candles.length - 1] ?? null;
				chartSource = payload.source;
				applyDataToChart(payload.candles);
			}
		} catch {
			// Keep existing candles if request fails
		} finally {
			loading = false;
		}
	}

	// Reload candles whenever token, timeframe, or initial live price anchor changes significantly
	$effect(() => {
		if (!chartReady) return;
		const mint = store.selectedMint;
		const symbol = store.selectedToken.symbol;
		const tf = store.timeframe;
		const livePrice = store.selectedToken.price;
		const key = `${mint}:${tf}`;
		const drifted =
			lastLoadedKey === key &&
			lastLoadedPrice > 0 &&
			Math.abs(livePrice - lastLoadedPrice) / lastLoadedPrice > 0.12;

		if (key !== lastLoadedKey || drifted) {
			lastLoadedKey = key;
			lastLoadedPrice = livePrice;
			untrack(() => {
				void loadCandles(mint, symbol, tf, livePrice);
			});
		}
	});

	// Toggle moving averages
	$effect(() => {
		const _show = showMA;
		if (chartReady && rawCandles.length > 0 && _show !== undefined) {
			untrack(() => {
				updateMASeries(rawCandles);
			});
		}
	});

	// Update latest candle with live micro-ticks (never mutates reactive state read by this effect)
	$effect(() => {
		const livePrice = store.selectedToken.price;
		if (!chartReady || !candleSeries || !volumeSeries) return;

		untrack(() => {
			if (rawCandles.length === 0) return;
			const stepSec = getTimeframeSeconds(store.timeframe);
			const nowBucket = Math.floor(Date.now() / 1000 / stepSec) * stepSec;
			const last = rawCandles[rawCandles.length - 1];

			if (nowBucket > last.time) {
				const nextCandle: CandlePoint = {
					time: nowBucket,
					open: last.close,
					high: Math.max(last.close, livePrice),
					low: Math.min(last.close, livePrice),
					close: livePrice,
					volume: 120 + Math.random() * 480
				};
				rawCandles.push(nextCandle);
				latestCandle = nextCandle;
				candleSeries?.update({
					time: nextCandle.time as UTCTimestamp,
					open: nextCandle.open,
					high: nextCandle.high,
					low: nextCandle.low,
					close: nextCandle.close
				});
				volumeSeries?.update({
					time: nextCandle.time as UTCTimestamp,
					value: nextCandle.volume,
					color:
						nextCandle.close >= nextCandle.open
							? 'rgba(16, 185, 129, 0.28)'
							: 'rgba(244, 63, 94, 0.28)'
				});
			} else {
				const updated: CandlePoint = {
					...last,
					close: livePrice,
					high: Math.max(last.high, livePrice),
					low: Math.min(last.low, livePrice),
					volume: last.volume + Math.random() * 140
				};
				rawCandles[rawCandles.length - 1] = updated;
				latestCandle = updated;
				candleSeries?.update({
					time: updated.time as UTCTimestamp,
					open: updated.open,
					high: updated.high,
					low: updated.low,
					close: updated.close
				});
				volumeSeries?.update({
					time: updated.time as UTCTimestamp,
					value: updated.volume,
					color:
						updated.close >= updated.open
							? 'rgba(16, 185, 129, 0.28)'
							: 'rgba(244, 63, 94, 0.28)'
				});
			}
		});
	});

	onMount(() => {
		buildChart();
		chartReady = true;
	});

	onDestroy(() => {
		resizeObserver?.disconnect();
		chart?.remove();
	});
</script>

<section class="flex h-full min-h-[340px] flex-col bg-[#070b11]">
	<!-- Chart Toolbar -->
	<div
		class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/70 bg-[#0a0f16] px-3 py-1.5"
	>
		<div class="flex items-center gap-1">
			{#each timeframes as tf (tf.key)}
				<button
					onclick={() => store.setTimeframe(tf.key)}
					class="cursor-pointer rounded px-2 py-1 font-mono text-[11px] font-semibold transition {store.timeframe ===
					tf.key
						? 'bg-purple-500/20 text-purple-300 ring-1 ring-purple-500/40'
						: 'text-slate-400 hover:bg-slate-800/60 hover:text-slate-200'}"
				>
					{tf.label}
				</button>
			{/each}

			<span class="mx-1.5 h-3.5 w-px bg-slate-800"></span>

			<button
				onclick={() => (showMA = !showMA)}
				class="cursor-pointer rounded px-2 py-1 text-[11px] font-semibold transition {showMA
					? 'bg-slate-800 text-sky-300'
					: 'text-slate-500 hover:text-slate-300'}"
			>
				MA(7/25)
			</button>
		</div>

		<div class="flex items-center gap-3 text-[10px]">
			{#if showMA}
				<div class="hidden items-center gap-2 font-mono sm:flex">
					<span class="text-sky-400">MA7</span>
					<span class="text-purple-400">MA25</span>
				</div>
			{/if}
			<span
				class="rounded-full px-2 py-0.5 font-medium {chartSource === 'live'
					? 'bg-emerald-500/10 text-emerald-400'
					: 'bg-amber-500/10 text-amber-400'}"
			>
				{chartSource === 'live' ? 'Live Candlestick Data' : 'Simulated Candlesticks'}
			</span>
		</div>
	</div>

	<!-- Chart Canvas Wrapper -->
	<div class="relative flex-1 overflow-hidden">
		<!-- OHLC Readout Overlay -->
		{#if displayCandle}
			<div
				class="pointer-events-none absolute top-2 left-3 z-10 flex flex-wrap items-center gap-x-3 gap-y-0.5 rounded bg-[#070b11]/75 px-2 py-1 font-mono text-[10px] backdrop-blur-sm"
			>
				<span class="text-slate-500">
					O <span class="text-slate-200">{formatPrice(displayCandle.open)}</span>
				</span>
				<span class="text-slate-500">
					H <span class="text-emerald-400">{formatPrice(displayCandle.high)}</span>
				</span>
				<span class="text-slate-500">
					L <span class="text-rose-400">{formatPrice(displayCandle.low)}</span>
				</span>
				<span class="text-slate-500">
					C
					<span
						class={displayCandle.close >= displayCandle.open
							? 'text-emerald-400'
							: 'text-rose-400'}
					>
						{formatPrice(displayCandle.close)}
					</span>
				</span>
				<span class="text-slate-500">
					Vol <span class="text-slate-300">{formatQty(displayCandle.volume)}</span>
				</span>
			</div>
		{/if}

		{#if loading}
			<div class="absolute inset-0 z-20 flex items-center justify-center bg-[#070b11]/60 backdrop-blur-[1px]">
				<div class="flex items-center gap-2 text-xs text-slate-400">
					<span class="h-3.5 w-3.5 animate-spin rounded-full border-2 border-purple-500 border-t-transparent"></span>
					<span>Loading {store.selectedToken.symbol} chart...</span>
				</div>
			</div>
		{/if}

		<div bind:this={chartContainer} class="h-full w-full min-h-[300px]"></div>
	</div>
</section>
