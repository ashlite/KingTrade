// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
import type { AuthContext } from '#lib/auth/types.ts';

declare global {
	namespace App {
		// interface Error {}
		interface Locals {
			/** Set by hooks.server.ts for authenticated and approved /api/* requests. */
			auth?: AuthContext;
		}
		// interface PageData {}
		// interface PageState {}
		// interface Platform {}
	}
}

export {};
