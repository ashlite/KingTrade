import { runAutomationCycle, type AutomationCycleSummary } from './automation.ts';
import { isFirebaseServerConfigured } from './firebase.ts';

interface SchedulerState {
	enabled: boolean;
	intervalSeconds: number;
	startedAt: number;
	lastTickAt: number | null;
	lastSummary: AutomationCycleSummary | null;
	lastError: string | null;
	running: boolean;
	timer: ReturnType<typeof setInterval> | null;
	startupTimer: ReturnType<typeof setTimeout> | null;
}

interface GlobalWithScheduler {
	__kingTradeAutomationScheduler?: SchedulerState;
}

function isDisabledFlag(value: string | undefined): boolean {
	const normalized = (value ?? '').trim().toLowerCase();
	return normalized === '0' || normalized === 'false' || normalized === 'off' || normalized === 'no';
}

function parseIntervalSeconds(): number {
	const raw = Number(process.env.AUTOMATION_TICK_SECONDS);
	if (!Number.isFinite(raw) || raw <= 0) return 60;
	return Math.max(10, Math.min(3600, Math.round(raw)));
}

function schedulerGlobal(): GlobalWithScheduler {
	return globalThis as unknown as GlobalWithScheduler;
}

/**
 * Scheduler internal ala cron yang berjalan di proses server (tanpa browser).
 * Dinyalakan sekali dari hook `init` SvelteKit. Bisa dimatikan dengan
 * AUTOMATION_SCHEDULER_ENABLED=false bila ingin memakai cron eksternal saja.
 */
export function startAutomationScheduler(): void {
	const g = schedulerGlobal();
	if (g.__kingTradeAutomationScheduler) return;

	const enabled = !isDisabledFlag(process.env.AUTOMATION_SCHEDULER_ENABLED);
	const state: SchedulerState = {
		enabled,
		intervalSeconds: parseIntervalSeconds(),
		startedAt: Date.now(),
		lastTickAt: null,
		lastSummary: null,
		lastError: null,
		running: false,
		timer: null,
		startupTimer: null
	};
	g.__kingTradeAutomationScheduler = state;

	if (!enabled) {
		console.log(
			'[automation] Scheduler internal nonaktif (AUTOMATION_SCHEDULER_ENABLED=false). Gunakan endpoint cron eksternal bila perlu.'
		);
		return;
	}

	const tick = async (): Promise<void> => {
		if (state.running) return;
		if (!isFirebaseServerConfigured()) return;
		state.running = true;
		try {
			const summary = await runAutomationCycle({ trigger: 'scheduler' });
			state.lastTickAt = Date.now();
			state.lastSummary = summary;
			state.lastError = null;
			if (summary.actions.length > 0) {
				console.log(
					`[automation] selesai: ${summary.actions.length} aksi untuk ${summary.usersProcessed}/${summary.usersChecked} pengguna (${summary.durationMs} ms)`
				);
			}
			for (const result of summary.results) {
				for (const error of result.errors) {
					console.error(`[automation] uid=${result.uid} error: ${error}`);
				}
			}
		} catch (error) {
			state.lastTickAt = Date.now();
			state.lastError = error instanceof Error ? error.message : 'unknown';
			console.error('[automation] siklus gagal:', error);
		} finally {
			state.running = false;
		}
	};

	state.timer = setInterval(() => {
		void tick();
	}, state.intervalSeconds * 1000);
	state.startupTimer = setTimeout(() => {
		void tick();
	}, 5000);
	// Jangan menahan proses tetap hidup hanya karena timer (server sudah menahan event loop).
	(state.timer as { unref?: () => void }).unref?.();
	(state.startupTimer as { unref?: () => void }).unref?.();

	console.log(
		`[automation] Scheduler internal aktif — tick tiap ${state.intervalSeconds} detik (otomasi berjalan di server tanpa browser).`
	);
}

export interface AutomationSchedulerStatus {
	enabled: boolean;
	intervalSeconds: number;
	startedAt: number | null;
	running: boolean;
	lastTickAt: number | null;
	lastActionCount: number;
	lastError: string | null;
}

export function getAutomationSchedulerStatus(): AutomationSchedulerStatus {
	const state = schedulerGlobal().__kingTradeAutomationScheduler;
	if (!state) {
		return {
			enabled: false,
			intervalSeconds: parseIntervalSeconds(),
			startedAt: null,
			running: false,
			lastTickAt: null,
			lastActionCount: 0,
			lastError: null
		};
	}
	return {
		enabled: state.enabled,
		intervalSeconds: state.intervalSeconds,
		startedAt: state.startedAt,
		running: state.running,
		lastTickAt: state.lastTickAt,
		lastActionCount: state.lastSummary?.actions.length ?? 0,
		lastError: state.lastError
	};
}
