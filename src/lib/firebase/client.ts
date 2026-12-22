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

/** Daftar nama env publik yang belum diisi (untuk layar panduan setup). */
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
 * Inisialisasi Firebase Auth secara lazy (hanya di browser) memakai dynamic import
 * agar SDK Firebase tidak dieksekusi saat SSR.
 */
export async function getFirebaseClientAuth(): Promise<Auth> {
	if (typeof window === 'undefined') {
		throw new Error('Firebase Auth hanya tersedia di browser.');
	}
	if (!isFirebaseClientConfigured()) {
		throw new Error('Konfigurasi Firebase Web belum lengkap.');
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
				// Gunakan persistensi default browser bila gagal.
			}
			return auth;
		})().catch((error) => {
			authInstance = null;
			throw error;
		});
	}
	return authInstance;
}
