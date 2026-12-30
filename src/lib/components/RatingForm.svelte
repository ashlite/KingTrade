<script lang="ts">
	import { untrack } from 'svelte';
	import { Pencil, Save, X } from '@lucide/svelte';
	import RatingStars from './RatingStars.svelte';
	import { store } from '#lib/store.svelte.ts';
	import { formatDate } from '#lib/trading/display.ts';
	import type { Position } from '#lib/trading/types.ts';

	let { position }: { position: Position } = $props();

	// The component is keyed by position id, so the initial rating is read once on purpose.
	let stars = $state<number>(untrack(() => position.rating?.stars ?? 0));
	let comment = $state(untrack(() => position.rating?.comment ?? ''));
	let editing = $state(untrack(() => !position.rating));
	let error = $state<string | null>(null);

	function startEditing() {
		stars = position.rating?.stars ?? 0;
		comment = position.rating?.comment ?? '';
		error = null;
		editing = true;
	}

	function cancelEditing() {
		stars = position.rating?.stars ?? 0;
		comment = position.rating?.comment ?? '';
		error = null;
		editing = false;
	}

	function submit(event: SubmitEvent) {
		event.preventDefault();
		error = null;
		if (stars < 1 || stars > 5) {
			error = 'Choose between 1 and 5 stars.';
			return;
		}
		if (!comment.trim()) {
			error = 'Add a comment explaining the rating.';
			return;
		}
		const result = store.ratePosition(position.id, stars as 1 | 2 | 3 | 4 | 5, comment);
		if (!result.ok) {
			error = result.message;
			return;
		}
		editing = false;
	}
</script>

{#if position.status !== 'closed'}
	<p class="rounded-xl border border-dashed border-slate-800 p-3 text-[11px] text-slate-500">
		Only closed positions can be rated. Close this position first to rate the decision.
	</p>
{:else}
	<div class="space-y-3">
		<div class="grid gap-2 sm:grid-cols-2">
			<div class="rounded-lg border border-slate-800/80 bg-[#080d14] p-2.5">
				<div class="mb-1 text-[9px] font-bold tracking-wider text-slate-500 uppercase">Opening note</div>
				<p class="text-[11px] leading-relaxed text-slate-300">
					{position.openDecision.note || 'No note recorded.'}
				</p>
			</div>
			<div class="rounded-lg border border-slate-800/80 bg-[#080d14] p-2.5">
				<div class="mb-1 text-[9px] font-bold tracking-wider text-slate-500 uppercase">Closing note</div>
				<p class="text-[11px] leading-relaxed text-slate-300">
					{position.closeDecision?.note || 'No note recorded.'}
				</p>
			</div>
		</div>

		{#if editing}
			<form onsubmit={submit} class="rounded-xl border border-slate-800 bg-[#080d14] p-3">
				<div class="mb-2 flex flex-wrap items-center justify-between gap-2">
					<span class="text-[11px] font-bold text-white">
						{position.rating ? 'Edit your rating' : 'Rate this closed position'}
					</span>
					<RatingStars value={stars} onChange={(value) => (stars = value)} size="lg" label="Position rating" />
				</div>
				<label for="rating-comment-{position.id}" class="mb-1 block text-[10px] text-slate-500">
					Comment — why did you give this score?
				</label>
				<textarea
					id="rating-comment-{position.id}"
					bind:value={comment}
					rows="3"
					maxlength="1000"
					placeholder="What worked, what did not, and what should change next time?"
					class="w-full resize-none rounded-lg border border-slate-800 bg-[#06090e] px-2.5 py-2 text-[11px] leading-relaxed text-slate-200 outline-none placeholder:text-slate-600 focus:border-purple-500/60"
				></textarea>
				{#if error}
					<p class="mt-1.5 text-[10px] font-semibold text-rose-300" role="alert">{error}</p>
				{/if}
				<div class="mt-2.5 flex flex-wrap items-center gap-2">
					<button
						type="submit"
						class="flex cursor-pointer items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-[11px] font-extrabold text-[#06090e] transition hover:bg-emerald-400"
					>
						<Save class="h-3.5 w-3.5" />
						{position.rating ? 'Update rating' : 'Save rating'}
					</button>
					{#if position.rating}
						<button
							type="button"
							onclick={cancelEditing}
							class="flex cursor-pointer items-center gap-1 rounded-lg border border-slate-700 px-3 py-1.5 text-[11px] font-semibold text-slate-300 transition hover:text-white"
						>
							<X class="h-3.5 w-3.5" /> Cancel
						</button>
					{/if}
				</div>
			</form>
		{:else if position.rating}
			<div class="rounded-xl border border-amber-500/25 bg-amber-500/5 p-3">
				<div class="flex flex-wrap items-center justify-between gap-2">
					<RatingStars value={position.rating.stars} size="md" label="Your rating" />
					<button
						type="button"
						onclick={startEditing}
						class="flex cursor-pointer items-center gap-1 rounded-lg border border-slate-700 px-2.5 py-1 text-[10px] font-semibold text-slate-300 transition hover:border-slate-600 hover:text-white"
					>
						<Pencil class="h-3 w-3" /> Edit rating
					</button>
				</div>
				<p class="mt-2 text-[11px] leading-relaxed text-slate-200">{position.rating.comment}</p>
				<p class="mt-2 font-mono text-[10px] text-slate-500">
					Rated on {formatDate(position.rating.ratedAt)}
					{#if position.rating.updatedAt > position.rating.ratedAt}
						· edited {formatDate(position.rating.updatedAt)}
					{/if}
				</p>
			</div>
		{/if}
	</div>
{/if}
