/** State global modal Versi & Changelog (dipasang di root layout). */
export const changelogModal = $state({ open: false });

export function openChangelog() {
	changelogModal.open = true;
}

export function closeChangelog() {
	changelogModal.open = false;
}
