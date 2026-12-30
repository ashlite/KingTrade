<script lang="ts">
	import { SlidersHorizontal, Zap, ArrowDownUp, Bot } from '@lucide/svelte';
	import { store, PRIORITY_FEES, SWAP_FEE_RATE } from '#lib/store.svelte.ts';
	import { agentStore } from '#lib/agent/store.svelte.ts';
	import { debateRunToPositionDecision } from '#lib/trading/legacy.ts';
	import { formatPrice, formatPriceRaw, formatQty, formatUsdc } from '#lib/market.ts';
	import type { OrderSide, OrderType, PriorityTier } from '#lib/types.ts';
	import type { DebateRun } from '#lib/agent/types.ts';
	import type { PositionDecision } from '#lib/trading/types.ts';

	let side = $state<OrderSide>('buy');
	let orderType = $state<OrderType>('market');
	let amountInput = $state('250');
	let limitPrice = $state('');
	let tradeNote = $state('');
	let slippagePct = $state(0.5);
	let priority = $state<PriorityTier>('fast');
	let showSettings = $state(false);
	let lastTokenMint = '';
	let closePromptOpen = $state(false);
	let closeNote = $state('');

	let token = $derived(store.selectedToken);
	let holdingQty = $derived(store.availableAmount(token.mint));
	let availableBalance = $derived(side === 'buy' ? store.usdcBalance : holdingQty);

	let numericAmount = $derived(Math.max(0, Number(amountInput) || 0));
	let effectivePrice = $derived(
		orderType === 'limit' && Number(limitPrice) > 0 ? Number(limitPrice) : token.price
	);

	let priorityFeeUsdc = $derived(PRIORITY_FEES[priority].solFee * store.solPrice);
	let estimatedOutput = $derived(
		side === 'buy'
			? Math.max(0, (numericAmount * (1 - SWAP_FEE_RATE) - priorityFeeUsdc) / Math.max(effectivePrice, 1e-12))
			: Math.max(0, numericAmount * effectivePrice * (1 - SWAP_FEE_RATE) - priorityFeeUsdc)
	);
	let swapFeeUsdc = $derived(
		side === 'buy' ? numericAmount * SWAP_FEE_RATE : numericAmount * effectivePrice * SWAP_FEE_RATE
	);
	let insufficientBalance = $derived(
		numericAmount > 0 && numericAmount > availableBalance + (side === 'buy' ? 1e-6 : 1e-8)
	);

	// Sync limit price input when user clicks Order Book row or switches token
	$effect(() => {
		if (store.limitPriceInput) {
			orderType = 'limit';
			limitPrice = formatPriceRaw(Number(store.limitPriceInput));
			store.limitPriceInput = null;
		}
	});

	$effect(() => {
		if (store.selectedMint !== lastTokenMint) {
			lastTokenMint = store.selectedMint;
			limitPrice = formatPriceRaw(store.selectedToken.price);
			amountInput = side === 'buy' ? '250' : '';
			tradeNote = '';
			closePromptOpen = false;
			closeNote = '';
		}
	});

	function pendingDebate(symbol: string): DebateRun | undefined {
		const now = Date.now();
		return agentStore.debateRuns.find(
			(run) =>
				run.symbol === symbol &&
				run.executionStatus === 'pending' &&
				now - run.timestamp < 86_400_000
		);
	}

	function switchSide(next: OrderSide) {
		side = next;
		amountInput = next === 'buy' ? '250' : holdingQty > 0 ? String(Number((holdingQty * 0.25).toFixed(4))) : '';
	}

	function setPercent(pct: number) {
		const raw = availableBalance * pct;
		if (raw <= 0) {
			amountInput = '0';
			return;
		}
		amountInput = side === 'buy' ? raw.toFixed(2) : Number(raw.toFixed(6)).toString();
	}

	function handleSubmit(e: SubmitEvent) {
		e.preventDefault();
		const note = tradeNote.trim() || undefined;
		const pendingRun = pendingDebate(token.symbol);
		if (orderType === 'market') {
			// Manual trades link to a pending debate run from the last 24 hours.
			const result = store.executeMarketOrder(
				token.mint,
				side,
				numericAmount,
				slippagePct,
				priority,
				{ note, decisionId: pendingRun?.runId }
			);
			if (result.ok) {
				tradeNote = '';
				if (side === 'sell') amountInput = '';
			}
		} else {
			const trigger = Number(limitPrice) || token.price;
			// A limit order placed after a debate carries the full decision record.
			let decision: PositionDecision | undefined;
			if (pendingRun) {
				decision = debateRunToPositionDecision(
					pendingRun,
					side === 'buy' ? 'entry' : 'exit',
					Date.now(),
					note
				);
			}
			const result = store.placeLimitOrder(
				token.mint,
				side,
				trigger,
				numericAmount,
				slippagePct,
				{ note, decision }
			);
			if (result.ok) {
				tradeNote = '';
				amountInput = side === 'buy' ? '250' : '';
			}
		}
	}

	function confirmClosePosition() {
		const note = closeNote.trim() || undefined;
		const pendingRun = pendingDebate(token.symbol);
		const result = store.executeMarketOrder(
			token.mint,
			'sell',
			holdingQty,
			slippagePct,
			priority,
			{ note, decisionId: pendingRun?.runId }
		);
		if (result.ok) {
			closePromptOpen = false;
			closeNote = '';
			amountInput = '';
			tradeNote = '';
		}
	}

	const slippageOptions = [0.1, 0.5, 1.0, 2.0];
</script>

<section class="flex flex-col border-b border-slate-800/80 bg-[#0c1118] p-3">
	<!-- Buy / Sell Tabs -->
	<div class="mb-3 grid grid-cols-2 gap-1 rounded-lg bg-[#06090e] p-1">
		<button
			onclick={() => switchSide('buy')}
			class="cursor-pointer rounded-md py-2 text-xs font-bold transition {side === 'buy'
				? 'bg-emerald-500 text-[#06090e] shadow-sm shadow-emerald-500/25'
				: 'text-slate-400 hover:text-slate-100'}"
		>
			Buy {token.symbol}
		</button>
		<button
			onclick={() => switchSide('sell')}
			class="cursor-pointer rounded-md py-2 text-xs font-bold transition {side === 'sell'
				? 'bg-rose-500 text-white shadow-sm shadow-rose-500/25'
				: 'text-slate-400 hover:text-slate-100'}"
		>
			Sell {token.symbol}
		</button>
	</div>

	<!-- Order Type + Settings Toggle -->
	<div class="mb-3 flex items-center justify-between">
		<div class="flex items-center gap-1 rounded-md border border-slate-800/80 bg-[#06090e] p-0.5">
			<button
				onclick={() => (orderType = 'market')}
				class="cursor-pointer rounded px-2.5 py-1 text-[11px] font-semibold transition {orderType === 'market'
					? 'bg-slate-800 text-white'
					: 'text-slate-400 hover:text-slate-200'}"
			>
				Market
			</button>
			<button
				onclick={() => {
					orderType = 'limit';
					if (!limitPrice) limitPrice = formatPriceRaw(token.price);
				}}
				class="cursor-pointer rounded px-2.5 py-1 text-[11px] font-semibold transition {orderType === 'limit'
					? 'bg-slate-800 text-white'
					: 'text-slate-400 hover:text-slate-200'}"
			>
				Limit
			</button>
		</div>

		<button
			onclick={() => (showSettings = !showSettings)}
			class="flex cursor-pointer items-center gap-1 rounded-md border border-slate-800 bg-[#06090e] px-2 py-1 text-[10px] font-semibold text-slate-300 transition hover:border-slate-700"
		>
			<SlidersHorizontal class="h-3 w-3 text-purple-400" />
			<span class="font-mono">{slippagePct}%</span>
		</button>
	</div>

	<!-- Slippage & Priority Settings Drawer -->
	{#if showSettings}
		<div class="mb-3 rounded-lg border border-slate-800 bg-[#070b11] p-2.5 text-[11px]">
			<div class="mb-1.5 flex items-center justify-between">
				<span class="font-medium text-slate-400">Slippage tolerance</span>
				<div class="flex gap-1">
					{#each slippageOptions as opt (opt)}
						<button
							onclick={() => (slippagePct = opt)}
							class="cursor-pointer rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold transition {slippagePct === opt
								? 'bg-purple-500/25 text-purple-300 ring-1 ring-purple-500/40'
								: 'bg-slate-800/70 text-slate-400 hover:text-white'}"
						>
							{opt}%
						</button>
					{/each}
				</div>
			</div>

			<div class="flex items-center justify-between pt-1">
				<span class="flex items-center gap-1 font-medium text-slate-400">
					<Zap class="h-3 w-3 text-amber-400" /> Priority
				</span>
				<div class="flex gap-1">
					{#each ['normal', 'fast', 'turbo'] as tier (tier)}
						<button
							onclick={() => (priority = tier as PriorityTier)}
							class="cursor-pointer rounded px-1.5 py-0.5 text-[10px] font-semibold transition {priority === tier
								? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40'
								: 'bg-slate-800/70 text-slate-400 hover:text-white'}"
						>
							{PRIORITY_FEES[tier as PriorityTier].label}
						</button>
					{/each}
				</div>
			</div>
		</div>
	{/if}

	<form onsubmit={handleSubmit} class="flex flex-col gap-2.5">
		<!-- Limit Price Field -->
		{#if orderType === 'limit'}
			<div class="rounded-lg border border-slate-800 bg-[#06090e] px-3 py-2 focus-within:border-purple-500/60">
				<div class="mb-1 flex items-center justify-between text-[10px] text-slate-500">
					<span>Limit Price</span>
					<button
						type="button"
						onclick={() => (limitPrice = formatPriceRaw(token.price))}
						class="cursor-pointer font-mono text-purple-400 hover:text-purple-300"
					>
						Use Market ({formatPrice(token.price)})
					</button>
				</div>
				<div class="flex items-center justify-between gap-2">
					<input
						type="number"
						step="any"
						min="0"
						bind:value={limitPrice}
						placeholder="0.00"
						class="w-full bg-transparent font-mono text-sm font-bold tabular-nums text-white outline-none"
					/>
					<span class="shrink-0 text-xs font-semibold text-slate-400">USDC</span>
				</div>
			</div>
		{/if}

		<!-- Amount Input -->
		<div
			class="rounded-lg border bg-[#06090e] px-3 py-2 transition {insufficientBalance
				? 'border-rose-500/70'
				: 'border-slate-800 focus-within:border-emerald-500/50'}"
		>
			<div class="mb-1 flex items-center justify-between text-[10px]">
				<span class="text-slate-500">Amount {side === 'buy' ? 'to Pay' : 'to Sell'}</span>
				<span class="font-mono text-slate-400">
					Balance:
					<span class="font-semibold text-slate-200">
						{side === 'buy' ? formatUsdc(store.usdcBalance) : `${formatQty(holdingQty)} ${token.symbol}`}
					</span>
				</span>
			</div>
			<div class="flex items-center justify-between gap-2">
				<input
					type="number"
					step="any"
					min="0"
					bind:value={amountInput}
					placeholder="0.00"
					class="w-full bg-transparent font-mono text-base font-bold tabular-nums text-white outline-none"
				/>
				<span
					class="shrink-0 rounded-md bg-slate-800/80 px-2 py-1 text-[11px] font-bold text-slate-200"
				>
					{side === 'buy' ? 'USDC' : token.symbol}
				</span>
			</div>
		</div>

		<!-- Percent Quick Buttons -->
		<div class="grid grid-cols-4 gap-1.5">
			{#each [0.25, 0.5, 0.75, 1] as pct (pct)}
				<button
					type="button"
					onclick={() => setPercent(pct)}
					class="cursor-pointer rounded-md border border-slate-800 bg-[#0d131c] py-1 font-mono text-[10px] font-semibold text-slate-300 transition hover:border-slate-600 hover:text-white"
				>
					{pct === 1 ? 'MAX' : `${pct * 100}%`}
				</button>
			{/each}
		</div>

		{#if holdingQty > 0 && !closePromptOpen}
			<div class="flex items-center justify-between gap-2 rounded-lg border border-rose-500/25 bg-rose-500/5 px-3 py-2">
				<div>
					<div class="text-[10px] font-bold text-rose-300">Close position</div>
					<div class="text-[9px] text-slate-500">Sell all {formatQty(holdingQty)} {token.symbol} at market</div>
				</div>
				<button
					type="button"
					onclick={() => {
						closePromptOpen = true;
						closeNote = '';
					}}
					class="cursor-pointer whitespace-nowrap rounded-lg border border-rose-500/35 bg-rose-500/15 px-2.5 py-1.5 text-[10px] font-bold text-rose-200 transition hover:bg-rose-500/25"
				>
					Close position
				</button>
			</div>
		{/if}

		{#if closePromptOpen}
			<div class="rounded-lg border border-rose-500/30 bg-[#0b0f16] p-3">
				<div class="text-[11px] font-bold text-white">Close {token.symbol} position</div>
				<p class="mt-0.5 text-[10px] leading-relaxed text-slate-400">
					Sells your full available size ({formatQty(holdingQty)} {token.symbol}) at market. Add an optional
					closing note for your records and rating.
				</p>
				<textarea
					bind:value={closeNote}
					rows="2"
					maxlength="280"
					placeholder="Why are you closing? (optional)"
					class="mt-2 w-full resize-none rounded-lg border border-slate-800 bg-[#06090e] px-2.5 py-2 text-[11px] leading-relaxed text-slate-200 outline-none placeholder:text-slate-600 focus:border-rose-500/50"
				></textarea>
				<div class="mt-2 flex items-center justify-end gap-2">
					<button
						type="button"
						onclick={() => {
							closePromptOpen = false;
							closeNote = '';
						}}
						class="cursor-pointer rounded-lg border border-slate-700 px-2.5 py-1.5 text-[10px] font-semibold text-slate-300 transition hover:text-white"
					>
						Cancel
					</button>
					<button
						type="button"
						onclick={confirmClosePosition}
						class="cursor-pointer rounded-lg bg-rose-500 px-3 py-1.5 text-[10px] font-extrabold text-white transition hover:bg-rose-400"
					>
						Confirm close
					</button>
				</div>
			</div>
		{/if}

		<!-- Optional Trade Note -->
		<div class="rounded-lg border border-slate-800 bg-[#06090e] px-3 py-2 transition focus-within:border-purple-500/60">
			<div class="mb-1 flex items-center justify-between text-[10px] text-slate-500">
				<span>Trade note (optional)</span>
				<span>{side === 'buy' ? 'Why you are entering' : 'Why you are selling'}</span>
			</div>
			<textarea
				bind:value={tradeNote}
				rows="2"
				maxlength="280"
				placeholder="Add context for your trade..."
				class="w-full resize-none bg-transparent text-[11px] leading-relaxed text-slate-200 outline-none placeholder:text-slate-600"
			></textarea>
		</div>

		<!-- Output Estimate -->
		<div class="flex items-center justify-between rounded-lg border border-slate-800/60 bg-[#090e15] px-3 py-2">
			<div class="flex items-center gap-1.5 text-[11px] text-slate-400">
				<ArrowDownUp class="h-3.5 w-3.5 text-slate-500" />
				<span>Estimated Receive</span>
			</div>
			<div class="text-right font-mono text-xs font-bold tabular-nums text-white">
				{#if side === 'buy'}
					{formatQty(estimatedOutput)} <span class="text-slate-400">{token.symbol}</span>
				{:else}
					{formatUsdc(estimatedOutput)}
				{/if}
			</div>
		</div>

		<!-- Fee Breakdown -->
		<div class="space-y-1 px-0.5 text-[10px]">
			<div class="flex items-center justify-between text-slate-500">
				<span>Execution Price</span>
				<span class="font-mono text-slate-300">{formatPrice(effectivePrice)}</span>
			</div>
			<div class="flex items-center justify-between text-slate-500">
				<span>Router Fee (0.1%)</span>
				<span class="font-mono text-slate-300">{formatUsdc(swapFeeUsdc)}</span>
			</div>
			<div class="flex items-center justify-between text-slate-500">
				<span>Priority Fee ({PRIORITY_FEES[priority].label})</span>
				<span class="font-mono text-slate-300">
					{PRIORITY_FEES[priority].solFee} SOL (~{formatUsdc(priorityFeeUsdc)})
				</span>
			</div>
		</div>

		<!-- CTA -->
		<button
			type="submit"
			disabled={numericAmount <= 0 || insufficientBalance}
			class="mt-1 flex h-10 w-full cursor-pointer items-center justify-center rounded-lg text-xs font-extrabold tracking-wide transition active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-45 {side === 'buy'
				? 'bg-emerald-500 text-[#06090e] shadow-lg shadow-emerald-500/20 hover:bg-emerald-400'
				: 'bg-rose-500 text-white shadow-lg shadow-rose-500/20 hover:bg-rose-400'}"
		>
			{#if insufficientBalance}
				Insufficient Balance
			{:else if orderType === 'limit'}
				Place Limit {side === 'buy' ? 'Buy' : 'Sell'} {token.symbol}
			{:else}
				{side === 'buy' ? 'Buy' : 'Sell'} {token.symbol} Now
			{/if}
		</button>

		<a
			href="/agent"
			class="flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-purple-500/30 bg-purple-500/10 text-[11px] font-semibold text-purple-200 transition hover:bg-purple-500/20"
		>
			<Bot class="h-3.5 w-3.5" />
			<span>Discuss {token.symbol} in the AI Trading Room</span>
		</a>
	</form>
</section>
