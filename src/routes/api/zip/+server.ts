import { error } from '@sveltejs/kit';
import { makeZip, predictLength } from 'client-zip';
import { createReadStream } from 'node:fs';
import { findAsset, safeName } from '#lib/server/split.ts';
import { KINDS } from '#lib/types.ts';
import type { RequestHandler } from './$types';

/**
 * GET /api/zip?name=<zip name>&video=<file>&audio=<file>[&audio=<file>...]
 * Streams the chosen tracks as one zip, laid out like the assets folder:
 * video/<file> and audio/<file>. Nothing is compressed (video and audio
 * already are) and nothing is buffered, so large files are fine.
 */
export const GET: RequestHandler = async ({ url }) => {
	const wanted = new Map<string, { kind: string; name: string }>();
	for (const kind of KINDS) {
		for (const name of url.searchParams.getAll(kind)) wanted.set(`${kind}/${name}`, { kind, name });
	}
	if (!wanted.size) error(400, 'No files were chosen.');
	if (wanted.size > 32) error(400, 'Too many files for one zip.');

	const entries: { name: string; file: string; size: number; modified: Date }[] = [];
	for (const [entryName, { kind, name }] of wanted) {
		const asset = await findAsset(kind, name);
		if (!asset) error(404, `${name} is no longer in the assets folder.`);
		entries.push({ ...asset, name: entryName });
	}

	// Files are opened one at a time, and closed even if the download is cancelled.
	async function* files() {
		for (const entry of entries) {
			const input = createReadStream(entry.file);
			try {
				yield { name: entry.name, lastModified: entry.modified, size: entry.size, input };
			} finally {
				input.destroy();
			}
		}
	}

	const zipName = `${safeName(url.searchParams.get('name') ?? 'tracks')}.zip`;
	const length = predictLength(entries.map((e) => ({ name: e.name, size: e.size })));

	return new Response(makeZip(files()), {
		headers: {
			'content-type': 'application/zip',
			'content-length': String(length),
			'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(zipName)}`,
			'cache-control': 'no-store'
		}
	});
};
