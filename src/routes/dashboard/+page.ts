import { redirect } from '@sveltejs/kit';
import type { PageLoad } from './$types';

/** The dashboard moved to the home page in v2.0.0; keep old links working permanently. */
export const load: PageLoad = ({ url }) => {
	throw redirect(308, `/${url.search}`);
};
