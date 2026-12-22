// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
import type { AuthContext } from '#lib/auth/types.ts';

declare global {
	namespace App {
		// interface Error {}
		interface Locals {
			/** Diisi oleh hooks.server.ts untuk request /api/* yang sudah terautentikasi & disetujui. */
			auth?: AuthContext;
		}
		// interface PageData {}
		// interface PageState {}
		// interface Platform {}
	}
}

export {};
