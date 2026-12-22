<script lang="ts">
	import { X, History, Tag, Sparkles, ShieldCheck } from '@lucide/svelte';
	import {
		APP_VERSION,
		CHANGELOG,
		CHANGE_TYPES,
		CHANGE_TYPE_META,
		formatReleaseDate
	} from '#lib/changelog.ts';
	import { changelogModal, closeChangelog } from '#lib/changelog.svelte.ts';

	let latestReleased = $derived(
		CHANGELOG.find((release) => release.version !== 'Unreleased') ?? CHANGELOG[0] ?? null
	);
	let totalReleases = $derived(CHANGELOG.filter((release) => release.version !== 'Unreleased').length);
	let totalChanges = $derived(CHANGELOG.reduce((sum, release) => sum + release.changes.length, 0));

	function handleKeydown(event: KeyboardEvent) {
		if (event.key === 'Escape' && changelogModal.open) closeChangelog();
	}
</script>

<svelte:window onkeydown={handleKeydown} />

{#if changelogModal.open}
	<div class="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4">
		<div
			class="absolute inset-0 bg-black/75 backdrop-blur-sm"
			role="presentation"
			onclick={closeChangelog}
		></div>

		<div
			class="relative z-10 flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-800 bg-[#0b1017] shadow-2xl"
			role="dialog"
			aria-modal="true"
			aria-labelledby="changelog-title"
		>
			<!-- Header -->
			<div
				class="flex items-start justify-between gap-3 border-b border-slate-800/80 bg-gradient-to-r from-purple-500/10 via-transparent to-emerald-500/10 p-4 sm:p-5"
			>
				<div class="flex items-center gap-3">
					<div
						class="solana-gradient-bg flex h-10 w-10 shrink-0 items-center justify-center rounded-xl shadow-lg shadow-purple-500/20"
					>
						<History class="h-5 w-5 text-[#06090e]" strokeWidth={2.4} />
					</div>
					<div>
						<div class="flex flex-wrap items-center gap-2">
							<h2 id="changelog-title" class="text-sm font-extrabold tracking-tight text-white sm:text-base">
								Versi &amp; Changelog
							</h2>
							<span
								class="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] font-bold text-emerald-300"
							>
								v{APP_VERSION}
							</span>
						</div>
						<p class="mt-0.5 text-[11px] text-slate-400">
							Riwayat rilis King Trade • {totalReleases} rilis • {totalChanges} perubahan tercatat
						</p>
					</div>
				</div>
				<button
					type="button"
					onclick={closeChangelog}
					aria-label="Tutup modal versi dan changelog"
					class="cursor-pointer rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white"
				>
					<X class="h-4 w-4" />
				</button>
			</div>

			<!-- Body -->
			<div class="flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">
				{#if latestReleased}
					<div
						class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-[#080d14] p-3.5"
					>
						<div class="flex items-center gap-3">
							<div
								class="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-800 bg-[#0d131c]"
							>
								<Tag class="h-4 w-4 text-purple-300" />
							</div>
							<div>
								<div class="text-[10px] font-semibold tracking-wider text-slate-500 uppercase">
									Versi Aplikasi
								</div>
								<div class="font-mono text-sm font-extrabold text-white">v{APP_VERSION}</div>
							</div>
						</div>
						<div class="text-left sm:text-right">
							<div class="flex items-center gap-1.5 sm:justify-end">
								<Sparkles class="h-3.5 w-3.5 text-emerald-400" />
								<span class="text-[11px] font-semibold text-emerald-300">Rilis terbaru</span>
							</div>
							<div class="mt-0.5 font-mono text-[10px] text-slate-400">
								{formatReleaseDate(latestReleased.date)}
							</div>
						</div>
					</div>
				{/if}

				{#each CHANGELOG as release, index (release.version)}
					{const isLatest = $derived(index === 0 && release.version !== 'Unreleased')}
					{const isUnreleased = $derived(release.version === 'Unreleased')}
					<article
						class="overflow-hidden rounded-xl border {isLatest
							? 'border-purple-500/35 bg-[#0a0f17]'
							: 'border-slate-800/80 bg-[#080d14]'}"
					>
						<header
							class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/70 px-4 py-3"
						>
							<div class="flex flex-wrap items-center gap-2">
								<span class="font-mono text-sm font-extrabold text-white">
									{isUnreleased ? 'Berikutnya' : `v${release.version}`}
								</span>
								{#if isLatest}
									<span
										class="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[9px] font-bold tracking-wider text-emerald-300 uppercase"
									>
										Terbaru
									</span>
								{/if}
								{#if isUnreleased}
									<span
										class="rounded-full border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-[9px] font-bold tracking-wider text-sky-300 uppercase"
									>
										Belum Dirilis
									</span>
								{/if}
							</div>
							<span class="font-mono text-[10px] text-slate-400">{formatReleaseDate(release.date)}</span>
						</header>

						<div class="space-y-3.5 p-4">
							{#if release.title}
								<p class="text-xs leading-relaxed text-slate-300">{release.title}</p>
							{/if}

							{#each CHANGE_TYPES as type (type)}
								{const items = $derived(release.changes.filter((change) => change.type === type))}
								{#if items.length > 0}
									{const meta = CHANGE_TYPE_META[type]}
									<div>
										<div class="mb-1.5 flex items-center gap-2">
											<span
												class="rounded border px-1.5 py-0.5 text-[9px] font-bold tracking-wider uppercase {meta.badgeClass}"
											>
												{meta.label}
											</span>
											<span class="font-mono text-[10px] text-slate-500">{items.length}</span>
										</div>
										<ul class="space-y-1.5">
											{#each items as item (item.text)}
												<li class="flex gap-2 text-[11px] leading-relaxed text-slate-300">
													<span class="mt-[7px] h-1 w-1 shrink-0 rounded-full {meta.dotClass}"></span>
													<span>{item.text}</span>
												</li>
											{/each}
										</ul>
									</div>
								{/if}
							{/each}
						</div>
					</article>
				{/each}
			</div>

			<!-- Footer -->
			<div
				class="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/80 bg-[#080d14] px-4 py-3"
			>
				<div class="flex items-center gap-2 text-[10px] text-slate-500">
					<ShieldCheck class="h-3.5 w-3.5 shrink-0 text-emerald-400" />
					<span>Semantic Versioning • sumber data: src/lib/changelog.json</span>
				</div>
				<button
					type="button"
					onclick={closeChangelog}
					class="cursor-pointer rounded-lg border border-slate-700 bg-[#121924] px-3 py-1.5 text-[11px] font-bold text-slate-200 transition hover:border-slate-600 hover:bg-slate-800"
				>
					Tutup
				</button>
			</div>
		</div>
	</div>
{/if}
