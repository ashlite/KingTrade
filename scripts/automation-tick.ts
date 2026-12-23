/**
 * Jalankan satu siklus otomasi server dari CLI (untuk crontab host / supervisor).
 * Contoh crontab (tiap menit):
 *   * * * * * cd "/path/ke/king-trade" && /usr/local/bin/bun run automation:tick >> /var/log/king-trade-automation.log 2>&1
 */
import { runAutomationCycle } from '../src/lib/server/automation.ts';

try {
	const summary = await runAutomationCycle({ trigger: 'cli' });
	console.log(
		JSON.stringify(
			{
				ok: true,
				trigger: summary.trigger,
				startedAt: new Date(summary.startedAt).toISOString(),
				durationMs: summary.durationMs,
				usersChecked: summary.usersChecked,
				usersProcessed: summary.usersProcessed,
				skipped: summary.skipped,
				actions: summary.actions,
				results: summary.results
			},
			null,
			2
		)
	);
	process.exit(0);
} catch (error) {
	console.error('[automation-tick] gagal:', error);
	process.exit(1);
}
