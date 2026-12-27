import { createWriteStream } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeWebStream } from 'node:stream/web';
import { safeExt } from './split.ts';

/** Only this app's own page may post here, not some other site open in the browser. */
export function isSameOrigin(request: Request, url: URL): boolean {
	const origin = request.headers.get('origin');
	return !origin || new URL(origin).host === url.host;
}

/** True when the visitor is on the computer running the app, not another device on the network. */
export function isThisComputer(address: string): boolean {
	return address === '::1' || address.startsWith('127.') || address.startsWith('::ffff:127.');
}

/**
 * Streams the request body (the raw file) into a fresh temp folder, never
 * holding it in memory. Call `discard()` when finished with it.
 */
export async function saveUpload(request: Request, name: string) {
	const dir = await mkdtemp(path.join(tmpdir(), 'demux-'));
	const discard = () => rm(dir, { recursive: true, force: true });
	const input = path.join(dir, `source${safeExt(name)}`);
	try {
		await pipeline(
			Readable.fromWeb(request.body as unknown as NodeWebStream<Uint8Array>),
			createWriteStream(input)
		);
	} catch (e) {
		await discard();
		throw e;
	}
	return { dir, input, discard };
}
