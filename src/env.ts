import { defineEnvVars } from '@sveltejs/kit/env';

const optionalString = (value: string | undefined) => value?.trim() ?? '';

/**
 * Variabel environment publik (aman dikirim ke browser) untuk Firebase Web SDK.
 * Semua opsional saat build; jika kosong aplikasi menampilkan layar panduan setup Firebase.
 * Variabel rahasia server (service account) dibaca di `src/lib/server/firebase.ts` via process.env.
 */
export const variables = defineEnvVars({
	PUBLIC_FIREBASE_API_KEY: {
		public: true,
		description: 'API key Firebase Web SDK (Project settings → General → Your apps).',
		schema: optionalString
	},
	PUBLIC_FIREBASE_AUTH_DOMAIN: {
		public: true,
		description: 'Auth domain Firebase, contoh: king-trade-xxxx.firebaseapp.com.',
		schema: optionalString
	},
	PUBLIC_FIREBASE_PROJECT_ID: {
		public: true,
		description: 'Project ID Firebase.',
		schema: optionalString
	},
	PUBLIC_FIREBASE_APP_ID: {
		public: true,
		description: 'App ID Firebase Web App.',
		schema: optionalString
	}
});
