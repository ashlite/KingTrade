import { apiFetch, readApiError } from './api.ts';

export type StateSection = 'trading' | 'agent';
export type CloudSyncStatus = 'idle' | 'syncing' | 'synced' | 'saving' | 'error';

export interface CloudSyncInfoEntry {
	status: CloudSyncStatus;
	lastSyncedAt: number | null;
	error: string | null;
}

/** Cloud sync status readable by UI components. */
export const cloudSyncInfo = $state<Record<StateSection, CloudSyncInfoEntry>>({
	trading: { status: 'idle', lastSyncedAt: null, error: null },
	agent: { status: 'idle', lastSyncedAt: null, error: null }
});

interface SyncMetaEntry {
	updatedAt: number;
	dirty: boolean;
}

type SyncMetaMap = Partial<Record<StateSection, SyncMetaEntry>>;

interface CloudSyncOptions {
	section: StateSection;
	/** User UID to keep local cache metadata separate between accounts in the same browser. */
	namespace?: string;
	getPayload: () => Record<string, unknown>;
	/** Return true when applying the remote payload changed the schema and should be pushed back. */
	applyPayload: (data: Record<string, unknown>) => boolean | void;
}

interface RemoteStateResponse {
	exists?: boolean;
	data?: Record<string, unknown> | null;
	updatedAt?: number | null;
}

const SYNC_META_KEY = 'king-trade-sync-meta-v1';
const PUSH_DEBOUNCE_MS = 600;
const PULL_INTERVAL_MS = 60_000;
const RETRY_DELAY_MS = 15_000;

function metaStorageKey(namespace?: string): string {
	return namespace ? `${SYNC_META_KEY}:${namespace}` : SYNC_META_KEY;
}

function readMetaMap(namespace?: string): SyncMetaMap {
	if (typeof localStorage === 'undefined') return {};
	try {
		const raw = localStorage.getItem(metaStorageKey(namespace));
		if (!raw) return {};
		const parsed = JSON.parse(raw) as unknown;
		return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
			? (parsed as SyncMetaMap)
			: {};
	} catch {
		return {};
	}
}

function writeMetaMap(map: SyncMetaMap, namespace?: string): void {
	if (typeof localStorage === 'undefined') return;
	try {
		localStorage.setItem(metaStorageKey(namespace), JSON.stringify(map));
	} catch {
		// Ignore quota/private mode errors; sync still works in memory.
	}
}

/**
 * Per-user state sync to Cloud Firestore through `/api/state/{section}`.
 * - localStorage remains the instant/offline cache.
 * - On initialization: cloud state wins when it exists; unsynced (`dirty`) or newer
 *   local state is pushed to the cloud.
 * - Every local change is debounced and pushed; changes from other devices are
 *   pulled on focus/online and on a periodic poll (60 seconds).
 */
export class CloudStateSync {
	private started = false;
	private ready = false;
	private applying = false;
	private pushing = false;
	private pushQueued = false;
	private changeCounter = 0;
	private pushTimer: ReturnType<typeof setTimeout> | null = null;
	private retryTimer: ReturnType<typeof setTimeout> | null = null;
	private pullTimer: ReturnType<typeof setInterval> | null = null;
	private readyPromise: Promise<void> = Promise.resolve();

	constructor(private readonly options: CloudSyncOptions) {}

	init(): void {
		if (this.started || typeof window === 'undefined') return;
		this.started = true;
		const info = cloudSyncInfo[this.options.section];
		info.status = 'syncing';
		info.error = null;
		this.readyPromise = this.initialSync();
		this.bindEvents();
		this.pullTimer = setInterval(() => {
			void this.pullRemote();
		}, PULL_INTERVAL_MS);
	}

	/** Promise that resolves after the initial sync (fetch/seed cloud state) completes. */
	whenReady(): Promise<void> {
		return this.readyPromise;
	}

	/** Called by the store whenever local state changes (after writing the localStorage cache). */
	markLocalChange(): void {
		if (typeof window === 'undefined' || this.applying) return;
		const info = cloudSyncInfo[this.options.section];
		this.setMeta({ updatedAt: Date.now(), dirty: true });
		this.changeCounter += 1;

		if (!this.ready) return; // processed after initialSync completes
		if (info.status !== 'error') {
			info.status = 'saving';
			info.error = null;
		}
		if (this.pushing) {
			this.pushQueued = true;
			return;
		}
		this.schedulePush(PUSH_DEBOUNCE_MS);
	}

	/** Forces an immediate push of local changes (or pulls remote changes). */
	async flush(): Promise<void> {
		if (!this.ready) return;
		if (this.metaEntry().dirty) await this.pushNow(true);
		else await this.pullRemote(true);
	}

	private bindEvents(): void {
		window.addEventListener('online', () => {
			void this.handleReconnect();
		});
		window.addEventListener('focus', () => {
			void this.pullRemote();
		});
		document.addEventListener('visibilitychange', () => {
			if (document.visibilityState === 'visible') void this.pullRemote();
			else if (this.metaEntry().dirty) void this.pushNow(false);
		});
	}

	private metaEntry(): SyncMetaEntry {
		const entry = readMetaMap(this.options.namespace)[this.options.section];
		if (entry && typeof entry.updatedAt === 'number') {
			return { updatedAt: entry.updatedAt, dirty: entry.dirty === true };
		}
		return { updatedAt: 0, dirty: false };
	}

	private setMeta(entry: SyncMetaEntry): void {
		const map = readMetaMap(this.options.namespace);
		map[this.options.section] = entry;
		writeMetaMap(map, this.options.namespace);
	}

	private schedulePush(delay: number): void {
		if (this.pushTimer) clearTimeout(this.pushTimer);
		this.pushTimer = setTimeout(() => {
			this.pushTimer = null;
			void this.pushNow();
		}, delay);
	}

	private scheduleRetry(): void {
		if (this.retryTimer) return;
		this.retryTimer = setTimeout(() => {
			this.retryTimer = null;
			void this.handleReconnect();
		}, RETRY_DELAY_MS);
	}

	private clearRetry(): void {
		if (this.retryTimer) {
			clearTimeout(this.retryTimer);
			this.retryTimer = null;
		}
	}

	private async handleReconnect(): Promise<void> {
		if (!this.ready) return;
		if (this.metaEntry().dirty) await this.pushNow(true);
		else await this.pullRemote(true);
	}

	private async requestRemote(): Promise<RemoteStateResponse> {
		const res = await apiFetch(`/api/state/${this.options.section}`, { cache: 'no-store' });
		if (!res.ok) {
			const err = await readApiError(res, 'Failed to load data from the cloud.');
			throw new Error(err.error);
		}
		return (await res.json()) as RemoteStateResponse;
	}

	private async initialSync(): Promise<void> {
		const info = cloudSyncInfo[this.options.section];
		let remote: RemoteStateResponse | null = null;
		let failed = false;
		try {
			remote = await this.requestRemote();
		} catch {
			failed = true;
		}

		if (remote && remote.exists && remote.data) {
			const local = this.metaEntry();
			const localNewer =
				local.dirty || (local.updatedAt > 0 && local.updatedAt > (remote.updatedAt ?? 0));
			if (localNewer) {
				this.setMeta({ updatedAt: local.updatedAt || Date.now(), dirty: true });
				await this.pushNow(true);
			} else {
				this.applyRemote(remote.data, Number(remote.updatedAt) || Date.now());
			}
		} else if (remote && !remote.exists) {
			// The cloud document does not exist yet → seed the user's local/default state to Firestore.
			this.setMeta({ updatedAt: Date.now(), dirty: true });
			await this.pushNow(true);
		} else if (failed) {
			info.status = 'error';
			info.error = 'Could not load cloud data; using local data.';
		}

		this.ready = true;
		const current = cloudSyncInfo[this.options.section];
		if (current.status === 'syncing') {
			current.status = 'synced';
			current.error = null;
		}
		if (this.metaEntry().dirty) {
			if (current.status === 'error') this.scheduleRetry();
			else void this.pushNow(true);
		}
	}

	private applyRemote(data: Record<string, unknown>, updatedAt: number): boolean {
		const info = cloudSyncInfo[this.options.section];
		this.applying = true;
		let migrated = false;
		try {
			migrated = this.options.applyPayload(data) === true;
			// A migrated payload is marked dirty so the upgraded state is pushed back to the cloud.
			this.setMeta({ updatedAt, dirty: migrated });
			info.lastSyncedAt = updatedAt;
			info.status = 'synced';
			info.error = null;
		} catch {
			info.status = 'error';
			info.error = 'Failed to apply cloud data to the app.';
		} finally {
			this.applying = false;
		}
		return migrated;
	}

	private async pushNow(force = false): Promise<void> {
		if (typeof window === 'undefined') return;
		if (this.pushing) {
			this.pushQueued = true;
			return;
		}
		if (!this.ready && !force) return;
		if (this.pushTimer) {
			clearTimeout(this.pushTimer);
			this.pushTimer = null;
		}

		const info = cloudSyncInfo[this.options.section];
		const versionAtStart = this.changeCounter;
		this.pushing = true;
		info.status = 'saving';
		info.error = null;
		let ok = false;

		try {
			const payload = this.options.getPayload();
			const res = await apiFetch(`/api/state/${this.options.section}`, {
				method: 'PUT',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ data: payload })
			});
			if (!res.ok) {
				const err = await readApiError(res, 'Failed to save data to the cloud.');
				throw new Error(err.error);
			}
			const body = (await res.json().catch(() => ({}))) as { updatedAt?: number };
			const stamp = Number(body.updatedAt) || Date.now();
			info.lastSyncedAt = stamp;

			if (this.changeCounter === versionAtStart) {
				this.setMeta({ updatedAt: stamp, dirty: false });
				info.status = 'synced';
				info.error = null;
			} else {
				// Local changes arrived while the push was in flight → send the latest payload again.
				this.pushQueued = true;
			}
			ok = true;
			this.clearRetry();
		} catch (error) {
			info.status = 'error';
			info.error = error instanceof Error ? error.message : 'Failed to save data to the cloud.';
			this.scheduleRetry();
		} finally {
			this.pushing = false;
			if (this.pushQueued) {
				this.pushQueued = false;
				if (this.metaEntry().dirty) {
					if (ok) void this.pushNow(true);
					else this.scheduleRetry();
				}
			}
		}
	}

	private async pullRemote(force = false): Promise<void> {
		if (!this.ready || this.pushing || this.applying || this.pushTimer) return;
		if (this.metaEntry().dirty) return;

		try {
			const remote = await this.requestRemote();
			if (!remote) return;
			const latest = this.metaEntry();
			if (latest.dirty || this.pushing || this.applying) return;
			if (!remote.exists || !remote.data) {
				// If the previous initial sync failed and the cloud is still empty, seed the local state.
				if (!remote.exists && latest.updatedAt === 0) {
					this.setMeta({ updatedAt: Date.now(), dirty: true });
					await this.pushNow(true);
				}
				return;
			}
			const remoteStamp = Number(remote.updatedAt) || 0;
			if (remoteStamp > latest.updatedAt || (force && remoteStamp !== latest.updatedAt)) {
				const migrated = this.applyRemote(remote.data, remoteStamp || Date.now());
				if (migrated) await this.pushNow(true);
			}
		} catch {
			// Transient network issue during polling: keep the local state.
		}
	}
}
