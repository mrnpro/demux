import { error } from '@sveltejs/kit';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { findAsset } from '#lib/server/split.ts';
import type { RequestHandler } from './$types';

const MIME: Record<string, string> = {
	'.mp4': 'video/mp4',
	'.m4v': 'video/mp4',
	'.mov': 'video/quicktime',
	'.mkv': 'video/x-matroska',
	'.webm': 'video/webm',
	'.avi': 'video/x-msvideo',
	'.ts': 'video/mp2t',
	'.flv': 'video/x-flv',
	'.m4a': 'audio/mp4',
	'.mp3': 'audio/mpeg',
	'.wav': 'audio/wav',
	'.opus': 'audio/ogg',
	'.ogg': 'audio/ogg',
	'.flac': 'audio/flac',
	'.ac3': 'audio/ac3',
	'.eac3': 'audio/eac3',
	'.mka': 'audio/x-matroska'
};

/**
 * GET /files/<video|audio>/<name> — streams a saved track.
 * Supports byte ranges so players can seek; add ?download to save the file.
 */
export const GET: RequestHandler = async ({ params, request, url }) => {
	const { name } = params;
	const info = await findAsset(params.kind, name);
	if (!info) error(404, 'Not found');
	const { file } = info;

	const headers = new Headers({
		'content-type': MIME[path.extname(name).toLowerCase()] ?? 'application/octet-stream',
		'accept-ranges': 'bytes',
		'cache-control': 'no-store'
	});
	if (url.searchParams.has('download')) {
		headers.set('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(name)}`);
	}
	if (info.size === 0) {
		headers.set('content-length', '0');
		return new Response(null, { headers });
	}

	let start = 0;
	let end = info.size - 1;
	let status = 200;
	const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range') ?? '');
	if (range && (range[1] || range[2])) {
		if (range[1] === '') {
			start = Math.max(0, info.size - Number(range[2]));
		} else {
			start = Number(range[1]);
			if (range[2] !== '') end = Math.min(Number(range[2]), info.size - 1);
		}
		if (start > end || start >= info.size) {
			return new Response(null, {
				status: 416,
				headers: { 'content-range': `bytes */${info.size}` }
			});
		}
		status = 206;
		headers.set('content-range', `bytes ${start}-${end}/${info.size}`);
	}
	headers.set('content-length', String(end - start + 1));

	const body = Readable.toWeb(createReadStream(file, { start, end })) as unknown as ReadableStream;
	return new Response(body, { status, headers });
};
