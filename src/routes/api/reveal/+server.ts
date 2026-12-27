import { json } from '@sveltejs/kit';
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { ASSET_ROOT } from '#lib/server/split.ts';
import { isSameOrigin, isThisComputer } from '#lib/server/upload.ts';
import type { RequestHandler } from './$types';

/**
 * POST /api/reveal — opens the assets folder in Finder (or the OS file manager).
 * Only for someone sitting at this computer: a phone on the network has no
 * business opening windows here.
 */
export const POST: RequestHandler = async ({ request, url, getClientAddress }) => {
	if (!isSameOrigin(request, url)) {
		return json({ message: 'Cross-site requests are not allowed.' }, { status: 403 });
	}
	if (!isThisComputer(getClientAddress())) {
		return json({ message: 'The folder can only be opened from the computer running the app.' }, { status: 403 });
	}

	await Promise.all(
		['video', 'audio', 'trimmed', 'capcut'].map((kind) => mkdir(path.join(ASSET_ROOT, kind), { recursive: true }))
	);
	const opener =
		process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open';
	const child = spawn(opener, [ASSET_ROOT], { stdio: 'ignore', detached: true });
	child.on('error', () => {});
	child.unref();

	return json({ ok: true });
};
