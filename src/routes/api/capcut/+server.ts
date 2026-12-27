import { error, json } from '@sveltejs/kit';
import { makeZip, predictLength } from 'client-zip';
import { exportCapcut, zipEntries, zipInputs } from '#lib/server/capcut.ts';
import { SplitError } from '#lib/server/split.ts';
import { isSameOrigin, saveUpload } from '#lib/server/upload.ts';
import { CUTOFF, INITIAL_PAUSE } from '#lib/silence.ts';
import type { RequestHandler } from './$types';

const clamp = (value: number, min: number, max: number, fallback: number) =>
	Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;

/**
 * POST /api/capcut?name=<file name>&cutoff=<dB below speech>&pause=<seconds>
 * The request body is the raw file. Pauses are found the same way as for a
 * rebuilt video, but instead of re-encoding, a CapCut project is saved to
 * assets/capcut/<name>/ with the video cut into clips on its timeline.
 */
export const POST: RequestHandler = async ({ request, url }) => {
	if (!isSameOrigin(request, url)) {
		return json({ message: 'Cross-site requests are not allowed.' }, { status: 403 });
	}
	if (!request.body) {
		return json({ message: 'No file was received.' }, { status: 400 });
	}

	const name = url.searchParams.get('name')?.trim() || 'video';
	const settings = {
		cutoff: clamp(Number(url.searchParams.get('cutoff')), CUTOFF.min, CUTOFF.max, CUTOFF.initial),
		minPause: clamp(Number(url.searchParams.get('pause')), 0.2, 10, INITIAL_PAUSE)
	};

	let upload: Awaited<ReturnType<typeof saveUpload>>;
	try {
		upload = await saveUpload(request, name);
	} catch {
		return json({ message: 'The upload was interrupted.' }, { status: 500 });
	}

	try {
		return json(await exportCapcut(upload.input, name, settings));
	} catch (e) {
		if (e instanceof SplitError) return json({ message: e.message }, { status: 422 });
		console.error('[capcut]', e);
		return json({ message: 'Something went wrong while building the CapCut project.' }, { status: 500 });
	} finally {
		await upload.discard();
	}
};

/**
 * GET /api/capcut?project=<name>
 * Streams a saved project as one zip: the project folder, with its video
 * inside, plus a short note on how to open it. Nothing is compressed or
 * buffered, so the size of the video doesn't matter.
 */
export const GET: RequestHandler = async ({ url }) => {
	const project = url.searchParams.get('project') ?? '';
	const entries = await zipEntries(project);
	if (!entries.length) error(404, 'That CapCut project is no longer in the assets folder.');

	const length = predictLength(
		entries.map((e) => (e.file ? { name: e.name, size: e.size ?? 0 } : { name: e.name }))
	);
	return new Response(makeZip(zipInputs(entries)), {
		headers: {
			'content-type': 'application/zip',
			'content-length': String(length),
			'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(`${project} (CapCut project).zip`)}`,
			'cache-control': 'no-store'
		}
	});
};
