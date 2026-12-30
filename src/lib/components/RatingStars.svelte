<script lang="ts">
	import { Star } from '@lucide/svelte';

	let {
		value = 0,
		onChange,
		size = 'md',
		label = 'Rating'
	}: {
		value?: number;
		onChange?: (stars: 1 | 2 | 3 | 4 | 5) => void;
		size?: 'sm' | 'md' | 'lg';
		label?: string;
	} = $props();

	const iconSize = $derived(size === 'sm' ? 'h-3.5 w-3.5' : size === 'lg' ? 'h-7 w-7' : 'h-5 w-5');
	const stars = [1, 2, 3, 4, 5] as const;
</script>

{#if onChange}
	<div class="flex items-center gap-1" role="group" aria-label={label}>
		{#each stars as star (star)}
			<button
				type="button"
				onclick={() => onChange?.(star)}
				aria-label="{star} star{star === 1 ? '' : 's'}"
				aria-pressed={value === star}
				class="cursor-pointer rounded p-0.5 transition hover:scale-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400"
			>
				<Star
					class="{iconSize} {star <= value ? 'text-amber-400' : 'text-slate-600'}"
					fill={star <= value ? 'currentColor' : 'none'}
				/>
			</button>
		{/each}
	</div>
{:else}
	<div class="flex items-center gap-0.5" role="img" aria-label="{label}: {value} out of 5 stars">
		{#each stars as star (star)}
			<Star
				class="{iconSize} {star <= value ? 'text-amber-400' : 'text-slate-700'}"
				fill={star <= value ? 'currentColor' : 'none'}
			/>
		{/each}
	</div>
{/if}
