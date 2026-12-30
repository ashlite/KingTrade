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
			return 'Incorrect email or password.';
		case 'auth/invalid-email':
			return 'Invalid email format.';
		case 'auth/user-disabled':
			return 'This account has been disabled in Firebase Authentication.';
		case 'auth/email-already-in-use':
			return 'This email is already registered. Sign in or use a different email.';
		case 'auth/weak-password':
			return 'The password is too weak (minimum 6 characters).';
		case 'auth/missing-password':
			return 'A password is required.';
		case 'auth/too-many-requests':
			return 'Too many sign-in attempts. Try again in a moment.';
		case 'auth/network-request-failed':
			return 'Could not connect to Firebase. Check your network.';
		case 'auth/popup-closed-by-user':
		case 'auth/cancelled-popup-request':
			return 'The Google sign-in window was closed before it finished.';
		case 'auth/popup-blocked':
			return 'The browser blocked the sign-in popup. Allow popups for this site and try again.';
		case 'auth/operation-not-allowed':
			return 'This sign-in method is not enabled in the Firebase Console (Authentication → Sign-in method).';
		case 'auth/unauthorized-domain':
			return 'This app domain is not listed in the Firebase Console (Authentication → Settings → Authorized domains).';
		case 'auth/configuration-not-found':
			return 'Firebase Authentication is not configured for this project.';
		case 'auth/invalid-api-key':
		case 'auth/api-key-not-valid':
		case 'auth/api-key-not-valid.-please-pass-a-valid-api-key.':
			return 'Invalid Firebase configuration: the API key was not recognized. Check the PUBLIC_FIREBASE_* variables in .env.';
		case 'auth/internal-error':
			return 'An internal Firebase error occurred. Try again.';
		default:
			return error instanceof Error && error.message
				? `Sign-in failed: ${error.message}`
				: 'Sign-in failed. Please try again.';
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
			// Leave the server status unknown when offline.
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
			this.errorMessage = `Failed to initialize Firebase Auth: ${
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
				this.errorMessage = 'Your session has expired. Please sign in again.';
				return false;
			}

			if (!response.ok) {
				const err = await readApiError(response, 'Failed to verify the sign-in session.');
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
			this.errorMessage = `Could not reach the authentication server: ${
				error instanceof Error ? error.message : 'unknown'
			}`;
			return false;
		}
	}

	/** Re-checks the user's approval status, limits and usage. */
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
			// Transient network issue: keep the last known state.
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
			// Sync twice so the latest displayName is definitely stored even if the
			// onAuthStateChanged listener fires first.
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
			// Ignore a Firebase sign-out failure; local state is reset regardless.
		}
	}
}

export const authStore = new AuthStore();
