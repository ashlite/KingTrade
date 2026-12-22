import {
	getFirebaseClientAuth,
	getMissingFirebasePublicEnv,
	isFirebaseClientConfigured
} from './firebase/client.ts';
import { readApiError } from './api.ts';
import type { UserProfile } from './auth/types.ts';

export type AuthStatus =
	| 'loading'
	| 'unconfigured'
	| 'unauthenticated'
	| 'pending'
	| 'suspended'
	| 'approved'
	| 'error';

export interface AuthActionResult {
	ok: boolean;
	error?: string;
}

export function mapFirebaseError(error: unknown): string {
	const code = (error as { code?: string } | null)?.code ?? '';
	switch (code) {
		case 'auth/invalid-credential':
		case 'auth/invalid-login-credentials':
		case 'auth/wrong-password':
		case 'auth/user-not-found':
			return 'Email atau kata sandi salah.';
		case 'auth/invalid-email':
			return 'Format email tidak valid.';
		case 'auth/user-disabled':
			return 'Akun ini dinonaktifkan di Firebase Authentication.';
		case 'auth/email-already-in-use':
			return 'Email sudah terdaftar. Silakan masuk atau gunakan email lain.';
		case 'auth/weak-password':
			return 'Kata sandi terlalu lemah (minimal 6 karakter).';
		case 'auth/missing-password':
			return 'Kata sandi wajib diisi.';
		case 'auth/too-many-requests':
			return 'Terlalu banyak percobaan login. Coba lagi beberapa saat lagi.';
		case 'auth/network-request-failed':
			return 'Koneksi ke Firebase gagal. Periksa jaringan Anda.';
		case 'auth/popup-closed-by-user':
		case 'auth/cancelled-popup-request':
			return 'Jendela login Google ditutup sebelum selesai.';
		case 'auth/popup-blocked':
			return 'Popup login diblokir browser. Izinkan popup untuk situs ini lalu coba lagi.';
		case 'auth/operation-not-allowed':
			return 'Metode login ini belum diaktifkan di Firebase Console (Authentication → Sign-in method).';
		case 'auth/unauthorized-domain':
			return 'Domain aplikasi ini belum terdaftar di Firebase Console (Authentication → Settings → Authorized domains).';
		case 'auth/configuration-not-found':
			return 'Firebase Authentication belum dikonfigurasi pada project ini.';
		case 'auth/invalid-api-key':
		case 'auth/api-key-not-valid':
		case 'auth/api-key-not-valid.-please-pass-a-valid-api-key.':
			return 'Konfigurasi Firebase tidak valid: API key tidak dikenali. Periksa variabel PUBLIC_FIREBASE_* pada .env.';
		case 'auth/internal-error':
			return 'Terjadi kesalahan internal Firebase. Coba lagi.';
		default:
			return error instanceof Error && error.message
				? `Login gagal: ${error.message}`
				: 'Login gagal. Silakan coba lagi.';
	}
}

class AuthStore {
	status = $state<AuthStatus>('loading');
	user = $state<UserProfile | null>(null);
	missingPublicEnv = $state<string[]>([]);
	serverConfigured = $state<boolean | null>(null);
	serverConfigError = $state<string | null>(null);
	errorMessage = $state<string | null>(null);
	actionPending = $state(false);
	refreshing = $state(false);

	isAdmin = $derived(this.user?.role === 'admin');
	isMaster = $derived(this.user?.isMaster === true);

	private initialized = false;
	private unsubscribe: (() => void) | null = null;
	private pollTimer: ReturnType<typeof setInterval> | null = null;
	private syncPromise: Promise<boolean> | null = null;

	init() {
		if (this.initialized || typeof window === 'undefined') return;
		this.initialized = true;
		this.missingPublicEnv = getMissingFirebasePublicEnv();

		window.addEventListener('king-trade:auth-check', () => {
			void this.refreshProfile();
		});
		window.addEventListener('king-trade:usage-updated', () => {
			void this.refreshProfile();
		});
		window.addEventListener('online', () => {
			void this.refreshProfile();
		});
		document.addEventListener('visibilitychange', () => {
			if (document.visibilityState === 'visible' && this.user) void this.refreshProfile();
		});

		void this.fetchServerConfig();

		if (!isFirebaseClientConfigured()) {
			this.status = 'unconfigured';
			return;
		}
		void this.setupFirebaseListener();
	}

	async fetchServerConfig(): Promise<void> {
		try {
			const response = await fetch('/api/auth/config');
			if (!response.ok) return;
			const data = (await response.json()) as {
				serverConfigured: boolean;
				projectId: string | null;
				error?: string | null;
			};
			this.serverConfigured = data.serverConfigured;
			this.serverConfigError = data.error ?? null;
		} catch {
			// Biarkan status server tidak diketahui bila offline.
		}
	}

	private async setupFirebaseListener(): Promise<void> {
		try {
			const auth = await getFirebaseClientAuth();
			const { onAuthStateChanged } = await import('firebase/auth');
			this.unsubscribe?.();
			this.unsubscribe = onAuthStateChanged(auth, (fbUser) => {
				if (fbUser) {
					this.status = 'loading';
					this.errorMessage = null;
					void this.syncProfile();
				} else {
					this.resetToSignedOut();
				}
			});
		} catch (error) {
			this.status = 'error';
			this.errorMessage = `Gagal menginisialisasi Firebase Auth: ${
				error instanceof Error ? error.message : 'unknown'
			}`;
		}
	}

	private resetToSignedOut() {
		this.user = null;
		this.errorMessage = null;
		this.syncPromise = null;
		this.stopPolling();
		this.status = 'unauthenticated';
	}

	private applyUser(user: UserProfile) {
		this.user = user;
		this.errorMessage = null;
		this.status = user.status;
	}

	private async getIdToken(): Promise<string | null> {
		const auth = await getFirebaseClientAuth();
		const current = auth.currentUser;
		if (!current) return null;
		return current.getIdToken();
	}

	private async syncProfile(): Promise<boolean> {
		if (this.syncPromise) return this.syncPromise;
		this.syncPromise = this.doSyncProfile().finally(() => {
			this.syncPromise = null;
		});
		return this.syncPromise;
	}

	private async doSyncProfile(): Promise<boolean> {
		try {
			const token = await this.getIdToken();
			if (!token) {
				this.resetToSignedOut();
				return false;
			}
			const response = await fetch('/api/auth/session', {
				method: 'POST',
				headers: { Authorization: `Bearer ${token}` }
			});

			if (response.status === 401) {
				await this.forceFirebaseSignOut();
				this.resetToSignedOut();
				this.errorMessage = 'Sesi login berakhir. Silakan masuk kembali.';
				return false;
			}

			if (!response.ok) {
				const err = await readApiError(response, 'Gagal memverifikasi sesi login.');
				await this.fetchServerConfig();
				this.status = 'error';
				this.errorMessage = `${err.error}${err.code ? ` (${err.code})` : ''}`;
				return false;
			}

			const data = (await response.json()) as { user: UserProfile };
			this.applyUser(data.user);
			this.startPolling();
			return true;
		} catch (error) {
			this.status = 'error';
			this.errorMessage = `Tidak dapat menghubungi server autentikasi: ${
				error instanceof Error ? error.message : 'unknown'
			}`;
			return false;
		}
	}

	/** Memeriksa ulang status persetujuan, limit, dan pemakaian pengguna. */
	async refreshProfile(): Promise<void> {
		if (this.refreshing) return;
		if (this.status === 'unauthenticated' || this.status === 'unconfigured' || this.status === 'loading') {
			return;
		}
		if (!isFirebaseClientConfigured()) return;

		this.refreshing = true;
		try {
			const token = await this.getIdToken();
			if (!token) {
				this.resetToSignedOut();
				return;
			}
			const response = await fetch('/api/auth/me', {
				headers: { Authorization: `Bearer ${token}` }
			});
			if (response.status === 401) {
				await this.forceFirebaseSignOut();
				this.resetToSignedOut();
				return;
			}
			if (!response.ok) return;

			const data = (await response.json()) as { user: UserProfile };
			this.applyUser(data.user);
		} catch {
			// Gangguan jaringan sesaat: pertahankan state terakhir.
		} finally {
			this.refreshing = false;
		}
	}

	private startPolling() {
		if (this.pollTimer) return;
		this.pollTimer = setInterval(() => {
			if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
			void this.refreshProfile();
		}, 20_000);
	}

	private stopPolling() {
		if (this.pollTimer) {
			clearInterval(this.pollTimer);
			this.pollTimer = null;
		}
	}

	async signIn(email: string, password: string): Promise<AuthActionResult> {
		this.actionPending = true;
		try {
			const auth = await getFirebaseClientAuth();
			const { signInWithEmailAndPassword } = await import('firebase/auth');
			await signInWithEmailAndPassword(auth, email.trim(), password);
			return { ok: true };
		} catch (error) {
			return { ok: false, error: mapFirebaseError(error) };
		} finally {
			this.actionPending = false;
		}
	}

	async signUp(name: string, email: string, password: string): Promise<AuthActionResult> {
		this.actionPending = true;
		try {
			const auth = await getFirebaseClientAuth();
			const { createUserWithEmailAndPassword, updateProfile } = await import('firebase/auth');
			const credential = await createUserWithEmailAndPassword(auth, email.trim(), password);
			if (name.trim()) {
				await updateProfile(credential.user, { displayName: name.trim() });
			}
			await credential.user.getIdToken(true);
			// Sinkronkan dua kali agar displayName terbaru pasti tersimpan
			// meskipun listener onAuthStateChanged sempat berjalan lebih dulu.
			await this.syncProfile();
			await this.syncProfile();
			return { ok: true };
		} catch (error) {
			return { ok: false, error: mapFirebaseError(error) };
		} finally {
			this.actionPending = false;
		}
	}

	async signInWithGoogle(): Promise<AuthActionResult> {
		this.actionPending = true;
		try {
			const auth = await getFirebaseClientAuth();
			const { GoogleAuthProvider, signInWithPopup } = await import('firebase/auth');
			const provider = new GoogleAuthProvider();
			provider.setCustomParameters({ prompt: 'select_account' });
			await signInWithPopup(auth, provider);
			return { ok: true };
		} catch (error) {
			return { ok: false, error: mapFirebaseError(error) };
		} finally {
			this.actionPending = false;
		}
	}

	async sendPasswordReset(email: string): Promise<AuthActionResult> {
		this.actionPending = true;
		try {
			const auth = await getFirebaseClientAuth();
			const { sendPasswordResetEmail } = await import('firebase/auth');
			await sendPasswordResetEmail(auth, email.trim());
			return { ok: true };
		} catch (error) {
			return { ok: false, error: mapFirebaseError(error) };
		} finally {
			this.actionPending = false;
		}
	}

	async signOutUser(): Promise<void> {
		this.actionPending = true;
		try {
			await this.forceFirebaseSignOut();
		} finally {
			this.resetToSignedOut();
			this.actionPending = false;
			if (typeof window !== 'undefined') window.location.replace('/');
		}
	}

	private async forceFirebaseSignOut(): Promise<void> {
		try {
			const auth = await getFirebaseClientAuth();
			const { signOut } = await import('firebase/auth');
			await signOut(auth);
		} catch {
			// Abaikan kegagalan sign-out Firebase; state lokal tetap direset.
		}
	}
}

export const authStore = new AuthStore();
