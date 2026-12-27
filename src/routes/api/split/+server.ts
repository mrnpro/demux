import { json } from '@sveltejs/kit';
import { splitFile, SplitError } from '#lib/server/split.ts';
import { isSameOrigin, saveUpload } from '#lib/server/upload.ts';
import { AUDIO_FORMATS, type AudioFormat } from '#lib/types.ts';
import type { RequestHandler } from './$types';

/**
 * POST /api/split?name=<file name>&audio=<original|mp3|wav|m4a>
 * The request body is the raw file. It is streamed to a temp folder (never
 * held in memory), split with ffmpeg, then the temp copy is removed.
 */
export const POST: RequestHandler = async ({ request, url }) => {
	if (!isSameOrigin(request, url)) {
		return json({ message: 'Cross-site requests are not allowed.' }, { status: 403 });
	}
	if (!request.body) {
		return json({ message: 'No file was received.' }, { status: 400 });
	}

	const name = url.searchParams.get('name')?.trim() || 'video';
	const asked = url.searchParams.get('audio') as AudioFormat;
	const format: AudioFormat = AUDIO_FORMATS.includes(asked) ? asked : 'original';

	let upload: Awaited<ReturnType<typeof saveUpload>>;
	try {
		upload = await saveUpload(request, name);
	} catch {
		return json({ message: 'The upload was interrupted.' }, { status: 500 });
	}

	try {
		return json(await splitFile(upload.input, name, format));
	} catch (e) {
		if (e instanceof SplitError) return json({ message: e.message }, { status: 422 });
		console.error('[split]', e);
		return json({ message: 'Something went wrong while splitting the file.' }, { status: 500 });
	} finally {
		await upload.discard();
	}
};
