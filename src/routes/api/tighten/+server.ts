import { json } from '@sveltejs/kit';
import { SplitError } from '#lib/server/split.ts';
import { tightenFile } from '#lib/server/tighten.ts';
import { isSameOrigin, saveUpload } from '#lib/server/upload.ts';
import { CUTOFF, INITIAL_PAUSE } from '#lib/silence.ts';
import type { TightenEvent } from '#lib/types.ts';
import type { RequestHandler } from './$types';

const clamp = (value: number, min: number, max: number, fallback: number) =>
	Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;

/**
 * POST /api/tighten?name=<file name>&cutoff=<dB below speech>&pause=<seconds>
 * The request body is the raw file. Pauses are found from the sound's
 * loudness, cut from picture and sound together, and the result is saved to
 * assets/trimmed.
 *
 * Rebuilding a video takes a while, so the reply is a stream of JSON lines
 * (see TightenEvent): progress as it goes, then the finished file or an error.
 * Closing the connection stops the work.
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

	const stop = new AbortController();
	const encoder = new TextEncoder();
	const body = new ReadableStream<Uint8Array>({
		async start(controller) {
			const emit = (event: TightenEvent) => {
				if (!stop.signal.aborted) controller.enqueue(encoder.encode(JSON.stringify(event) + '\n'));
			};
			try {
				const result = await tightenFile(upload.input, name, settings, emit, stop.signal);
				emit({ type: 'done', result });
			} catch (e) {
				if (!(e instanceof SplitError) && !stop.signal.aborted) console.error('[tighten]', e);
				emit({
					type: 'error',
					message: e instanceof SplitError ? e.message : 'Something went wrong while rebuilding the video.'
				});
			} finally {
				await upload.discard();
				if (!stop.signal.aborted) controller.close();
			}
		},
		cancel() {
			stop.abort(); // the page went away: stop ffmpeg
		}
	});

	return new Response(body, {
		headers: { 'content-type': 'application/x-ndjson', 'cache-control': 'no-store' }
	});
};
