import {
	PUBLIC_FIREBASE_API_KEY,
	PUBLIC_FIREBASE_APP_ID,
	PUBLIC_FIREBASE_AUTH_DOMAIN,
	PUBLIC_FIREBASE_PROJECT_ID
} from '$app/env/public';
import type { Auth } from 'firebase/auth';

export interface FirebaseWebConfig {
	apiKey: string;
	authDomain: string;
	projectId: string;
	appId: string;
}

export function getFirebaseWebConfig(): FirebaseWebConfig {
	return {
		apiKey: PUBLIC_FIREBASE_API_KEY,
		authDomain: PUBLIC_FIREBASE_AUTH_DOMAIN,
		projectId: PUBLIC_FIREBASE_PROJECT_ID,
		appId: PUBLIC_FIREBASE_APP_ID
	};
}

/** Names of public env variables that are still empty (for the setup guide screen). */
export function getMissingFirebasePublicEnv(): string[] {
	const entries: Array<[string, string]> = [
		['PUBLIC_FIREBASE_API_KEY', PUBLIC_FIREBASE_API_KEY],
		['PUBLIC_FIREBASE_AUTH_DOMAIN', PUBLIC_FIREBASE_AUTH_DOMAIN],
		['PUBLIC_FIREBASE_PROJECT_ID', PUBLIC_FIREBASE_PROJECT_ID],
		['PUBLIC_FIREBASE_APP_ID', PUBLIC_FIREBASE_APP_ID]
	];
	return entries.filter(([, value]) => !value).map(([name]) => name);
}

export function isFirebaseClientConfigured(): boolean {
	return getMissingFirebasePublicEnv().length === 0;
}

let authInstance: Promise<Auth> | null = null;

/**
 * Lazily initializes Firebase Auth (browser only) with a dynamic import so the
 * Firebase SDK is never executed during SSR.
 */
export async function getFirebaseClientAuth(): Promise<Auth> {
	if (typeof window === 'undefined') {
		throw new Error('Firebase Auth is only available in the browser.');
	}
	if (!isFirebaseClientConfigured()) {
		throw new Error('The Firebase Web configuration is incomplete.');
	}
	if (!authInstance) {
		authInstance = (async () => {
			const [{ getApps, initializeApp }, { getAuth, browserLocalPersistence, setPersistence }] =
				await Promise.all([import('firebase/app'), import('firebase/auth')]);
			const app = getApps().length > 0 ? getApps()[0] : initializeApp(getFirebaseWebConfig());
			const auth = getAuth(app);
			try {
				await setPersistence(auth, browserLocalPersistence);
			} catch {
				// Fall back to the browser's default persistence when this fails.
			}
			return auth;
		})().catch((error) => {
			authInstance = null;
			throw error;
		});
	}
	return authInstance;
}
