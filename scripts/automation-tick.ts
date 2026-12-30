/**
 * Run one server automation cycle from the CLI (for a host crontab / supervisor).
 * Example crontab (every minute):
 *   * * * * * cd "/path/to/king-trade" && /usr/local/bin/bun run automation:tick >> /var/log/king-trade-automation.log 2>&1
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
	console.error('[automation-tick] failed:', error);
	process.exit(1);
}
