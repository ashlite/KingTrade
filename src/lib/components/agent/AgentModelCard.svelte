<script lang="ts">
	import { ShieldCheck, Radar, Search, LineChart, ShieldAlert, Sparkles } from '@lucide/svelte';
	import ModelSelect from '#lib/components/ModelSelect.svelte';
	import { agentStore } from '#lib/agent/store.svelte.ts';
	import { AGENT_LABELS } from '#lib/agent/defaults.ts';
	import type { AgentId } from '#lib/agent/types.ts';

	let { agentId }: { agentId: AgentId } = $props();

	const AGENT_META: Record<AgentId, { icon: typeof ShieldCheck; hint: string }> = {
		supervisor: { icon: ShieldCheck, hint: 'Portfolio manager and sole executor — a strong reasoning model is recommended.' },
		hunter: { icon: Radar, hint: 'Scores filtered new tokens and explains each signal.' },
		researcher: { icon: Search, hint: 'Social, news and narrative research; uses the web-search key when configured.' },
		analyst: { icon: LineChart, hint: 'Reads indicator numbers computed from real candles across 5m–1h.' },
		advocate: { icon: ShieldAlert, hint: "Devil's advocate, cost estimates and the virtual stop-loss." },
		coach: { icon: Sparkles, hint: 'Long introspection inputs — a strong model is recommended for the Coach.' }
	};

	let meta = $derived(AGENT_META[agentId]);
	let cfg = $derived(agentStore.moduleConfigs[agentId]);

	function updateConfigField(field: 'temperature' | 'maxTokens', raw: string) {
		const value = Number(raw);
		if (!Number.isFinite(value)) return;
		agentStore.updateAgentModel(agentId, {
			[field]:
				field === 'temperature'
					? Math.max(0, Math.min(2, value))
					: Math.max(100, Math.min(8000, Math.round(value)))
		});
	}
</script>

<div class="rounded-xl border border-slate-800/80 bg-[#080d14] p-3">
	<div class="flex items-start justify-between gap-2">
		<div class="flex items-center gap-2">
			<div class="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-700 bg-[#0c121b]">
				<meta.icon class="h-4 w-4 text-purple-300" />
			</div>
			<div>
				<h3 class="text-xs font-extrabold text-white">{AGENT_LABELS[agentId]}</h3>
				<p class="text-[10px] text-slate-500">{meta.hint}</p>
			</div>
		</div>
		<span class="rounded bg-slate-800/80 px-1.5 py-0.5 font-mono text-[9px] text-slate-400">{agentId}</span>
	</div>

	<div class="mt-2.5 grid gap-2 sm:grid-cols-2">
		<div>
			<div class="mb-1 text-[9px] font-bold tracking-wider text-slate-500 uppercase">Primary model</div>
			<ModelSelect
				id={`model-${agentId}`}
				value={cfg.model}
				models={agentStore.availableModels}
				tone="primary"
				onselect={(modelId) => agentStore.updateAgentModel(agentId, { model: modelId })}
			/>
		</div>
		<div>
			<div class="mb-1 text-[9px] font-bold tracking-wider text-slate-500 uppercase">Fallback model</div>
			<ModelSelect
				id={`fallback-${agentId}`}
				value={cfg.fallback}
				models={agentStore.availableModels}
				tone="fallback"
				onselect={(modelId) => agentStore.updateAgentModel(agentId, { fallback: modelId })}
			/>
		</div>
	</div>

	<div class="mt-2 grid grid-cols-2 gap-2">
		<label class="block">
			<span class="mb-1 block text-[9px] font-bold tracking-wider text-slate-500 uppercase">Temperature</span>
			<input
				type="number"
				min="0"
				max="2"
				step="0.05"
				value={cfg.temperature}
				onchange={(event) => updateConfigField('temperature', event.currentTarget.value)}
				class="w-full rounded-lg border border-slate-800 bg-[#06090e] px-2.5 py-1.5 font-mono text-[10px] text-slate-200 outline-none focus:border-purple-500/60"
			/>
		</label>
		<label class="block">
			<span class="mb-1 block text-[9px] font-bold tracking-wider text-slate-500 uppercase">Max tokens</span>
			<input
				type="number"
				min="100"
				max="8000"
				step="50"
				value={cfg.maxTokens}
				onchange={(event) => updateConfigField('maxTokens', event.currentTarget.value)}
				class="w-full rounded-lg border border-slate-800 bg-[#06090e] px-2.5 py-1.5 font-mono text-[10px] text-slate-200 outline-none focus:border-purple-500/60"
			/>
		</label>
	</div>
</div>
