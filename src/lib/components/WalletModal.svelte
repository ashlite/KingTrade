<script lang="ts">
	import { X, Wallet, ShieldCheck, LogOut, Sparkles } from '@lucide/svelte';
	import { store } from '#lib/store.svelte.ts';
	import { shortenAddress } from '#lib/market.ts';

	const providers: Array<{
		id: 'Phantom' | 'Solflare' | 'Backpack' | 'Demo';
		name: string;
		desc: string;
		color: string;
		badge?: string;
	}> = [
		{
			id: 'Demo',
			name: 'Paper Trading Wallet',
			desc: 'Start paper trading right away with a virtual 10,000 USDC balance',
			color: '#14f195',
			badge: 'Recommended'
		},
		{
			id: 'Phantom',
			name: 'Phantom',
			desc: 'The most popular Solana browser wallet',
			color: '#ab9ff2'
		},
		{
			id: 'Solflare',
			name: 'Solflare',
			desc: 'Non-custodial wallet for the Solana ecosystem',
			color: '#fc822b'
		},
		{
			id: 'Backpack',
			name: 'Backpack',
			desc: 'Multi-chain & xNFT wallet for Solana',
			color: '#e33e3f'
		}
	];
</script>

{#if store.walletModalOpen}
	<div
		class="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
		role="dialog"
		aria-modal="true"
		aria-label="Solana wallet connection"
	>
		<div class="w-full max-w-md rounded-2xl border border-slate-800 bg-[#0d131c] p-5 shadow-2xl">
			<div class="mb-4 flex items-center justify-between">
				<div class="flex items-center gap-2.5">
					<div class="solana-gradient-bg flex h-8 w-8 items-center justify-center rounded-lg">
						<Wallet class="h-4 w-4 text-[#06090e]" />
					</div>
					<div>
						<h2 class="text-sm font-bold text-white">Solana Wallet</h2>
						<p class="text-[11px] text-slate-400">Choose a provider to connect to King Trade</p>
					</div>
				</div>
				<button
					onclick={() => (store.walletModalOpen = false)}
					class="cursor-pointer rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white"
				>
					<X class="h-4 w-4" />
				</button>
			</div>

			{#if store.wallet.connected && store.wallet.address}
				<div class="mb-4 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3.5">
					<div class="flex items-center justify-between">
						<div>
							<div class="text-[11px] font-semibold text-emerald-300">
								Connected via {store.wallet.provider}
							</div>
							<div class="mt-0.5 font-mono text-xs text-white">
								{shortenAddress(store.wallet.address, 8, 8)}
							</div>
						</div>
						<button
							onclick={() => store.disconnectWallet()}
							class="flex cursor-pointer items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/15 px-2.5 py-1.5 text-[11px] font-semibold text-rose-300 hover:bg-rose-500/25"
						>
							<LogOut class="h-3.5 w-3.5" />
							Disconnect
						</button>
					</div>
				</div>
			{/if}

			<div class="space-y-2">
				{#each providers as p (p.id)}
					<button
						onclick={() => store.connectWallet(p.id)}
						class="flex w-full cursor-pointer items-center gap-3 rounded-xl border border-slate-800 bg-[#090d14] p-3 text-left transition hover:border-purple-500/50 hover:bg-[#111827]"
					>
						<div
							class="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-xs font-extrabold text-[#06090e]"
							style="background: {p.color}"
						>
							{#if p.id === 'Demo'}
								<Sparkles class="h-4 w-4" />
							{:else}
								{p.name.slice(0, 2).toUpperCase()}
							{/if}
						</div>
						<div class="min-w-0 flex-1">
							<div class="flex items-center gap-2">
								<span class="text-xs font-bold text-white">{p.name}</span>
								{#if p.badge}
									<span class="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-300">
										{p.badge}
									</span>
								{/if}
							</div>
							<div class="mt-0.5 text-[11px] text-slate-400">{p.desc}</div>
						</div>
					</button>
				{/each}
			</div>

			<div class="mt-4 flex items-start gap-2 rounded-lg border border-slate-800/80 bg-[#070b11] p-2.5 text-[10px] text-slate-400">
				<ShieldCheck class="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
				<span>
					Order execution in this version runs safely in <strong class="text-slate-200">Paper Trading Mode</strong> — no real funds are ever withdrawn from your wallet.
				</span>
			</div>
		</div>
	</div>
{/if}
