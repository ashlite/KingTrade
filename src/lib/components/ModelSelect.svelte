<script lang="ts">
	import { tick } from 'svelte';
	import { Check, ChevronDown, Search, TriangleAlert, X } from '@lucide/svelte';
	import type { OpenRouterModelInfo } from '#lib/agent/types.ts';

	interface Props {
		id?: string;
		value: string;
		models: OpenRouterModelInfo[];
		placeholder?: string;
		tone?: 'primary' | 'fallback';
		disabled?: boolean;
		onselect: (modelId: string) => void;
	}

	let {
		id,
		value,
		models,
		placeholder = 'Pilih model',
		tone = 'primary',
		disabled = false,
		onselect
	}: Props = $props();

	let open = $state(false);
	let query = $state('');
	let highlight = $state(0);
	let wrapperEl = $state<HTMLDivElement>();
	let triggerEl = $state<HTMLButtonElement>();
	let searchEl = $state<HTMLInputElement>();
	let listEl = $state<HTMLDivElement>();

	let selectedModel = $derived(models.find((m) => m.id === value) ?? null);
	let selectedMissing = $derived(Boolean(value) && models.length > 0 && !selectedModel);
	let filtered = $derived.by(() => {
		const tokens = query
			.trim()
			.toLowerCase()
			.split(/\s+/)
			.filter(Boolean);
		if (tokens.length === 0) return models;
		return models.filter((m) => {
			const haystack = `${m.name} ${m.id}`.toLowerCase();
			return tokens.every((token) => haystack.includes(token));
		});
	});

	function formatPrice(n: number): string {
		if (!Number.isFinite(n) || n <= 0) return '$0';
		if (n < 0.01) return `$${n.toFixed(4)}`;
		if (n < 1) return `$${Number(n.toFixed(3))}`;
		return `$${Number(n.toFixed(2))}`;
	}

	function priceLabel(model: OpenRouterModelInfo): string {
		if (model.pricingUnknown) return 'Harga variabel';
		if (model.promptPricePerM <= 0 && model.completionPricePerM <= 0) return 'Gratis';
		return `${formatPrice(model.promptPricePerM)} / ${formatPrice(model.completionPricePerM)}`;
	}

	function formatContext(n: number): string {
		if (!Number.isFinite(n) || n <= 0) return '—';
		if (n >= 1_000_000) return `${Number((n / 1_000_000).toFixed(1))}M`;
		if (n >= 1000) return `${Math.round(n / 1000)}K`;
		return String(n);
	}

	function triggerTitle(): string {
		if (selectedModel) {
			const context = selectedModel.contextLength
				? `, konteks ${formatContext(selectedModel.contextLength)}`
				: '';
			return `${selectedModel.name} (${selectedModel.id}) — ${priceLabel(selectedModel)} per 1M token${context}`;
		}
		if (value) return `${value} — tidak ada di katalog OpenRouter saat ini`;
		return placeholder;
	}

	function scrollToHighlight() {
		void tick().then(() => {
			const el = listEl?.querySelector<HTMLElement>(`[data-index="${highlight}"]`);
			el?.scrollIntoView({ block: 'nearest' });
		});
	}

	function resetHighlightToSelected() {
		const idx = models.findIndex((m) => m.id === value);
		highlight = idx >= 0 ? idx : 0;
		scrollToHighlight();
	}

	async function toggleMenu() {
		if (disabled) return;
		open = !open;
		if (!open) return;
		query = '';
		resetHighlightToSelected();
		await tick();
		searchEl?.focus();
	}

	function closeMenu(refocus = false) {
		if (!open) return;
		open = false;
		if (refocus) triggerEl?.focus();
	}

	function choose(model: OpenRouterModelInfo) {
		closeMenu(true);
		if (model.id !== value) onselect(model.id);
	}

	function handleQueryInput(next: string) {
		query = next;
		highlight = 0;
		if (listEl) listEl.scrollTop = 0;
	}

	function clearQuery() {
		handleQueryInput('');
		searchEl?.focus();
	}

	function handleWindowClick(event: MouseEvent) {
		if (!open) return;
		const target = event.target;
		if (target instanceof Node && wrapperEl && !wrapperEl.contains(target)) closeMenu(false);
	}

	function handleSearchKeydown(event: KeyboardEvent) {
		if (event.key === 'Escape') {
			event.preventDefault();
			closeMenu(true);
			return;
		}
		if (event.key === 'ArrowDown') {
			event.preventDefault();
			if (filtered.length === 0) return;
			highlight = Math.min(filtered.length - 1, highlight + 1);
			scrollToHighlight();
			return;
		}
		if (event.key === 'ArrowUp') {
			event.preventDefault();
			if (filtered.length === 0) return;
			highlight = Math.max(0, highlight - 1);
			scrollToHighlight();
			return;
		}
		if (event.key === 'Home') {
			event.preventDefault();
			highlight = 0;
			scrollToHighlight();
			return;
		}
		if (event.key === 'End') {
			event.preventDefault();
			highlight = Math.max(0, filtered.length - 1);
			scrollToHighlight();
			return;
		}
		if (event.key === 'Enter') {
			event.preventDefault();
			const model = filtered[highlight];
			if (model) choose(model);
		}
	}
</script>

<svelte:window onclick={handleWindowClick} />

<div class="relative" bind:this={wrapperEl}>
	<button
		bind:this={triggerEl}
		type="button"
		{id}
		{disabled}
		aria-haspopup="listbox"
		aria-expanded={open}
		title={triggerTitle()}
		onclick={toggleMenu}
		class="flex h-8 w-full cursor-pointer items-center justify-between gap-1.5 rounded-lg border border-slate-800 bg-[#06090e] px-2 text-left font-mono text-[10px] outline-none transition hover:border-slate-700 focus:border-purple-500/60 disabled:cursor-not-allowed disabled:opacity-50 {tone === 'fallback'
			? 'text-slate-300'
			: 'text-slate-100'} {selectedMissing
			? 'border-amber-500/50'
			: open
				? 'border-purple-500/60'
				: ''}"
	>
		<span class="min-w-0 flex-1 truncate">
			{#if selectedModel}
				{selectedModel.id}
			{:else if value}
				<span class="text-amber-300">{value}</span>
			{:else}
				<span class="text-slate-500">{placeholder}</span>
			{/if}
		</span>
		{#if selectedMissing}
			<TriangleAlert class="h-3 w-3 shrink-0 text-amber-400" />
		{/if}
		<ChevronDown
			class="h-3 w-3 shrink-0 text-slate-500 transition {open ? 'rotate-180' : ''}"
		/>
	</button>

	{#if selectedMissing}
		<div
			class="mt-0.5 truncate text-[9px] text-amber-400/90"
			title="Model ini tidak ada di katalog OpenRouter saat ini; klik untuk memilih model pengganti."
		>
			Tidak ada di katalog terkini
		</div>
	{/if}

	{#if open}
		<div
			class="absolute left-0 z-50 mt-1 w-[340px] max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-slate-700 bg-[#0b1017] shadow-2xl shadow-black/70"
		>
			<div class="border-b border-slate-800 p-2">
				<div class="relative">
					<Search
						class="pointer-events-none absolute top-1/2 left-2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500"
					/>
					<input
						bind:this={searchEl}
						type="text"
						value={query}
						oninput={(e) => handleQueryInput(e.currentTarget.value)}
						onkeydown={handleSearchKeydown}
						placeholder="Cari model (nama, provider, ID)..."
						aria-label="Cari model OpenRouter"
						spellcheck="false"
						autocomplete="off"
						class="h-8 w-full rounded-lg border border-slate-800 bg-[#06090e] pr-7 pl-7 font-mono text-[11px] text-slate-100 placeholder-slate-500 outline-none focus:border-purple-500/60"
					/>
					{#if query}
						<button
							type="button"
							onclick={clearQuery}
							aria-label="Hapus pencarian"
							class="absolute top-1/2 right-2 -translate-y-1/2 cursor-pointer text-slate-500 hover:text-slate-200"
						>
							<X class="h-3.5 w-3.5" />
						</button>
					{/if}
				</div>
				<div class="mt-1.5 flex items-center justify-between px-0.5 text-[9px] text-slate-500">
					<span>{filtered.length} dari {models.length} model</span>
					<span>Terbaru di atas · harga per 1M token</span>
				</div>
			</div>

			<div
				bind:this={listEl}
				role="listbox"
				aria-label="Daftar model OpenRouter"
				class="max-h-72 overflow-y-auto p-1"
			>
				{#if filtered.length === 0}
					<div class="px-2 py-6 text-center text-[11px] text-slate-500">
						{query
							? `Tidak ada model yang cocok dengan "${query}".`
							: 'Daftar model belum tersedia.'}
					</div>
				{:else}
					{#each filtered as m, i (m.id)}
						<button
							type="button"
							role="option"
							aria-selected={m.id === value}
							data-index={i}
							tabindex="-1"
							onclick={() => choose(m)}
							onmouseenter={() => (highlight = i)}
							class="flex w-full cursor-pointer items-start gap-2 rounded-lg px-2 py-2 text-left transition {i ===
							highlight
								? 'bg-slate-800/80'
								: 'hover:bg-slate-800/50'} {m.id === value ? 'ring-1 ring-purple-500/40' : ''}"
						>
							<div class="min-w-0 flex-1">
								<div class="flex items-center gap-1.5">
									<span class="truncate text-[11px] font-semibold text-slate-100">{m.name}</span>
									{#if m.id === value}
										<Check class="h-3 w-3 shrink-0 text-emerald-400" />
									{/if}
								</div>
								<div class="mt-0.5 truncate font-mono text-[9px] text-slate-500">{m.id}</div>
							</div>
							<div class="shrink-0 text-right font-mono text-[9px] leading-tight text-slate-400">
								<div>{priceLabel(m)}</div>
								<div class="text-slate-500">{formatContext(m.contextLength)} ctx</div>
							</div>
						</button>
					{/each}
				{/if}
			</div>
		</div>
	{/if}
</div>
