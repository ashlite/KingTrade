import { defineEnvVars } from '@sveltejs/kit/env';

const optionalString = (value: string | undefined) => value?.trim() ?? '';

/**
 * Public environment variables (safe to send to the browser) for the Firebase Web SDK.
 * All optional at build time; when empty the app shows the Firebase setup guide screen.
 * Server secrets (service account) are read in `src/lib/server/firebase.ts` via process.env.
 */
export const variables = defineEnvVars({
	PUBLIC_FIREBASE_API_KEY: {
		public: true,
		description: 'Firebase Web SDK API key (Project settings → General → Your apps).',
		schema: optionalString
	},
	PUBLIC_FIREBASE_AUTH_DOMAIN: {
		public: true,
		description: 'Firebase auth domain, for example: king-trade-xxxx.firebaseapp.com.',
		schema: optionalString
	},
	PUBLIC_FIREBASE_PROJECT_ID: {
		public: true,
		description: 'Firebase project ID.',
		schema: optionalString
	},
	PUBLIC_FIREBASE_APP_ID: {
		public: true,
		description: 'Firebase Web App ID.',
		schema: optionalString
	}
});
