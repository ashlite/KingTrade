/** Display-only formatting helpers for positions, transactions and the dashboard. */

export function formatDateTime(timestamp: number | null | undefined): string {
	if (!timestamp || !Number.isFinite(timestamp)) return '—';
	return new Date(timestamp).toLocaleString('en-US', {
		day: '2-digit',
		month: 'short',
		year: 'numeric',
		hour: '2-digit',
		minute: '2-digit'
	});
}

export function formatDate(timestamp: number | null | undefined): string {
	if (!timestamp || !Number.isFinite(timestamp)) return '—';
	return new Date(timestamp).toLocaleDateString('en-US', {
		day: '2-digit',
		month: 'short',
		year: 'numeric'
	});
}

export function formatDuration(startMs: number | null | undefined, endMs: number | null | undefined): string {
	if (!startMs || !endMs || !Number.isFinite(startMs) || !Number.isFinite(endMs)) return '—';
	const totalSeconds = Math.max(0, Math.round((endMs - startMs) / 1000));
	if (totalSeconds < 60) return `${totalSeconds}s`;
	const totalMinutes = Math.floor(totalSeconds / 60);
	if (totalMinutes < 60) return `${totalMinutes}m`;
	const totalHours = Math.floor(totalMinutes / 60);
	if (totalHours < 24) return `${totalHours}h ${totalMinutes % 60}m`;
	const days = Math.floor(totalHours / 24);
	return `${days}d ${totalHours % 24}h`;
}

export function shortMint(mint: string): string {
	if (!mint) return '';
	return mint.length <= 10 ? mint : `${mint.slice(0, 4)}…${mint.slice(-4)}`;
}

export function signedUsdc(value: number): string {
	const abs = Math.abs(value).toLocaleString('en-US', {
		minimumFractionDigits: 2,
		maximumFractionDigits: 2
	});
	return `${value > 0 ? '+' : value < 0 ? '-' : ''}$${abs}`;
}
