import { spawn } from 'node:child_process';
import { mkdir, open, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { HOP } from '#lib/silence.ts';
import {
	KINDS,
	type Asset,
	type AudioFormat,
	type Envelope,
	type Kind,
	type SplitResult
} from '#lib/types.ts';
import { encodeLevels, peaksFromLevels, readLevels } from './levels.ts';

/** Where results are written: assets/video, assets/audio, assets/trimmed and assets/capcut. */
export const ASSET_ROOT = path.resolve(process.env.ASSET_DIR ?? 'assets');

/** A problem worth showing to the person who dropped the file. */
export class SplitError extends Error {}

export type ProbeStream = {
	codec_type?: string;
	codec_name?: string;
	width?: number;
	height?: number;
	channels?: number;
	sample_rate?: string;
	avg_frame_rate?: string;
	r_frame_rate?: string;
	disposition?: { attached_pic?: number };
	/** Phone videos are often stored sideways with a note to turn them */
	side_data_list?: { rotation?: number }[];
	tags?: { rotate?: string };
};
type Probe = { streams?: ProbeStream[]; format?: { duration?: string } };

// ---------------------------------------------------------------- binaries

const located = new Map<string, Promise<string | null>>();

function works(cmd: string): Promise<boolean> {
	return new Promise((resolve) => {
		const child = spawn(cmd, ['-version'], { stdio: 'ignore' });
		child.on('error', () => resolve(false));
		child.on('close', (code) => resolve(code === 0));
	});
}

/** Finds ffmpeg/ffprobe even when the server was started with a bare PATH. */
function locate(name: 'ffmpeg' | 'ffprobe'): Promise<string | null> {
	let found = located.get(name);
	if (!found) {
		found = (async () => {
			const candidates = [
				process.env[`${name.toUpperCase()}_PATH`],
				name,
				`/opt/homebrew/bin/${name}`,
				`/usr/local/bin/${name}`,
				`/usr/bin/${name}`
			].filter((c): c is string => Boolean(c));
			for (const candidate of candidates) {
				if (await works(candidate)) return candidate;
			}
			return null;
		})();
		located.set(name, found);
		// Don't remember a miss, so installing ffmpeg later works without a restart.
		found.then((hit) => {
			if (!hit) located.delete(name);
		});
	}
	return found;
}

export async function ffmpegReady(): Promise<boolean> {
	const [a, b] = await Promise.all([locate('ffmpeg'), locate('ffprobe')]);
	return Boolean(a && b);
}

export function run(cmd: string, args: string[]): Promise<string> {
	return new Promise((resolve, reject) => {
		const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
		let out = '';
		let err = '';
		child.stdout.on('data', (d) => (out += d));
		child.stderr.on('data', (d) => (err = (err + d).slice(-6000)));
		child.on('error', reject);
		child.on('close', (code) => {
			if (code === 0) return resolve(out);
			const tail = err.trim().split('\n').slice(-2).join(' ');
			reject(new Error(tail || `${path.basename(cmd)} exited with code ${code}`));
		});
	});
}

/** Reads which tracks a file has. Throws a SplitError if it can't be read. */
export async function inspect(input: string) {
	const [ffmpeg, ffprobe] = await Promise.all([locate('ffmpeg'), locate('ffprobe')]);
	if (!ffmpeg || !ffprobe) {
		throw new SplitError('ffmpeg is not installed. Run "brew install ffmpeg", then try again.');
	}

	let info: Probe;
	try {
		info = JSON.parse(
			await run(ffprobe, ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', input])
		);
	} catch {
		throw new SplitError("That file isn't a video ffmpeg can read.");
	}

	const streams = info.streams ?? [];
	const videoStreams = streams.filter(
		(s) => s.codec_type === 'video' && !s.disposition?.attached_pic
	);
	const audioStreams = streams.filter((s) => s.codec_type === 'audio');
	if (!videoStreams.length && !audioStreams.length) {
		throw new SplitError('No video or audio tracks were found in that file.');
	}

	const seconds = Number(info.format?.duration);
	const duration = Number.isFinite(seconds) && seconds > 0 ? seconds : null;
	return { ffmpeg, videoStreams, audioStreams, duration };
}

// ------------------------------------------------------------------ naming

/** Makes any text safe to use as a file name. */
export function safeName(name: string): string {
	const clean = (name.replaceAll('\\', '/').split('/').pop() ?? '')
		.normalize('NFC')
		.replace(/[^\p{L}\p{M}\p{N} ._()-]+/gu, '_')
		.replace(/^[. ]+/, '')
		.trim()
		.slice(0, 100);
	return clean || 'video';
}

/** The uploaded file's name without its extension. */
export function safeBase(name: string): string {
	return safeName(name.replace(/\.[^./\\]+$/, ''));
}

export function safeExt(name: string): string {
	const ext = path.extname(name).toLowerCase();
	return /^\.[a-z0-9]{1,5}$/.test(ext) ? ext : '';
}

/** Looks up a saved file by folder and file name, refusing anything outside assets/. */
export async function findAsset(
	kind: string,
	name: string
): Promise<{ file: string; size: number; modified: Date } | null> {
	if (!KINDS.includes(kind as Kind)) return null;
	if (!name || name !== path.basename(name) || name.startsWith('.')) return null;
	const file = path.join(ASSET_ROOT, kind, name);
	const info = await stat(file).catch(() => null);
	return info?.isFile() ? { file, size: info.size, modified: info.mtime } : null;
}

/** Claims a free file name (name.ext, name-2.ext, ...) so two uploads never collide. */
export async function reserve(kind: Kind, base: string, ext: string): Promise<string> {
	const dir = path.join(ASSET_ROOT, kind);
	await mkdir(dir, { recursive: true });
	for (let n = 1; ; n++) {
		const target = path.join(dir, n === 1 ? `${base}${ext}` : `${base}-${n}${ext}`);
		try {
			const handle = await open(target, 'wx');
			await handle.close();
			return target;
		} catch (e) {
			if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
		}
	}
}

// ----------------------------------------------------------------- formats

const VIDEO_EXTS = new Set(['.mp4', '.m4v', '.mov', '.mkv', '.webm', '.avi', '.ts', '.flv']);
const FASTSTART = new Set(['.mp4', '.m4v', '.mov', '.m4a']);

/** Containers that can hold each audio codec untouched. */
const COPY_EXT: Record<string, string> = {
	aac: '.m4a',
	alac: '.m4a',
	mp3: '.mp3',
	opus: '.opus',
	vorbis: '.ogg',
	flac: '.flac',
	ac3: '.ac3',
	eac3: '.eac3',
	pcm_s16le: '.wav',
	pcm_s24le: '.wav',
	pcm_s32le: '.wav',
	pcm_f32le: '.wav'
};

const CODEC_LABEL: Record<string, string> = {
	h264: 'H.264',
	hevc: 'HEVC',
	vp8: 'VP8',
	vp9: 'VP9',
	av1: 'AV1',
	prores: 'ProRes',
	mpeg4: 'MPEG-4',
	mpeg2video: 'MPEG-2',
	aac: 'AAC',
	alac: 'ALAC',
	mp3: 'MP3',
	opus: 'Opus',
	vorbis: 'Vorbis',
	flac: 'FLAC',
	ac3: 'AC-3',
	eac3: 'E-AC-3'
};

function codecLabel(codec?: string): string {
	if (!codec) return 'Unknown codec';
	if (codec.startsWith('pcm_')) return 'PCM';
	return CODEC_LABEL[codec] ?? codec.toUpperCase();
}

function audioPlan(format: AudioFormat, codec?: string) {
	switch (format) {
		case 'mp3':
			return { exts: ['.mp3'], args: ['-c:a', 'libmp3lame', '-q:a', '2'], label: 'MP3' };
		case 'wav':
			return { exts: ['.wav'], args: ['-c:a', 'pcm_s16le'], label: 'WAV' };
		case 'm4a':
			return { exts: ['.m4a'], args: ['-c:a', 'aac', '-b:a', '192k'], label: 'AAC' };
		default:
			return {
				exts: [COPY_EXT[codec ?? ''] ?? '.mka', '.mka'],
				args: ['-c:a', 'copy'],
				label: codecLabel(codec)
			};
	}
}

// ------------------------------------------------------------------ ffmpeg

/** Runs ffmpeg into the first container that accepts the track. */
async function writeAsset(
	ffmpeg: string,
	kind: Kind,
	base: string,
	exts: string[],
	build: (target: string) => string[]
): Promise<string> {
	let lastError: unknown;
	for (const ext of new Set(exts)) {
		const target = await reserve(kind, base, ext);
		try {
			const extra = FASTSTART.has(ext) ? ['-movflags', '+faststart'] : [];
			await run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', ...build(target), ...extra, target]);
			return target;
		} catch (e) {
			lastError = e;
			await rm(target, { force: true });
		}
	}
	throw lastError;
}

export async function toAsset(
	kind: Kind,
	file: string,
	facts: string[],
	peaks: number[] = []
): Promise<Asset> {
	const name = path.basename(file);
	return {
		kind,
		name,
		url: `/files/${kind}/${encodeURIComponent(name)}`,
		size: (await stat(file)).size,
		facts,
		peaks
	};
}

export function reason(e: unknown): string {
	return e instanceof Error ? e.message : String(e);
}

// -------------------------------------------------------------------- main

/**
 * Separates one media file into a silent video file and one audio file per
 * audio track. Tracks are copied, not re-encoded, unless an audio format was
 * asked for.
 */
export async function splitFile(
	input: string,
	originalName: string,
	format: AudioFormat
): Promise<SplitResult> {
	const { ffmpeg, videoStreams, audioStreams, duration } = await inspect(input);

	const base = safeBase(originalName);
	const srcExt = safeExt(originalName);
	const notes: string[] = [];

	let video: Asset | null = null;
	if (videoStreams.length) {
		const wanted = VIDEO_EXTS.has(srcExt) ? srcExt : '.mkv';
		try {
			const file = await writeAsset(ffmpeg, 'video', base, [wanted, '.mkv'], () => [
				'-i', input, '-map', '0:V', '-c', 'copy'
			]);
			if (path.extname(file) !== wanted) {
				notes.push(`The picture was saved as .mkv because ${wanted} couldn't hold it on its own.`);
			}
			const s = videoStreams[0];
			const facts = [codecLabel(s.codec_name)];
			if (s.width && s.height) facts.push(`${s.width}×${s.height}`);
			video = await toAsset('video', file, facts);
		} catch (e) {
			throw new SplitError(`ffmpeg couldn't write the video track. ${reason(e)}`);
		}
	} else {
		notes.push('This file has no picture, so only the sound was saved.');
	}

	const audio: Asset[] = [];
	let envelope: Envelope | null = null;
	for (const [i, s] of audioStreams.entries()) {
		const trackBase = audioStreams.length > 1 ? `${base}.track-${i + 1}` : base;
		const plan = audioPlan(format, s.codec_name);
		try {
			const file = await writeAsset(ffmpeg, 'audio', trackBase, plan.exts, () => [
				'-i', input, '-map', `0:a:${i}`, ...plan.args
			]);
			const facts = [plan.label];
			if (s.channels) facts.push(s.channels === 1 ? 'Mono' : s.channels === 2 ? 'Stereo' : `${s.channels} ch`);
			const rate = Number(s.sample_rate);
			if (rate) facts.push(`${+(rate / 1000).toFixed(1)} kHz`);

			// Loudness over time: draws the waveform, and lets the page preview pause cuts.
			const levels = await readLevels(ffmpeg, input, i).catch(() => new Uint8Array());
			if (i === 0 && levels.length) envelope = { hop: HOP, levels: encodeLevels(levels) };
			audio.push(await toAsset('audio', file, facts, peaksFromLevels(levels)));
		} catch (e) {
			notes.push(`Audio track ${i + 1} couldn't be saved. ${reason(e)}`);
		}
	}
	if (!audioStreams.length) {
		notes.push('This video has no sound, so only the picture was saved.');
	}

	if (!video && !audio.length) {
		throw new SplitError(notes.at(-1) ?? 'Nothing could be saved from that file.');
	}

	// With two or more tracks, offer them together as one zip.
	const saved = video ? [video, ...audio] : audio;
	let zip: string | null = null;
	if (saved.length > 1) {
		const query = new URLSearchParams({ name: base });
		for (const asset of saved) query.append(asset.kind, asset.name);
		zip = `/api/zip?${query}`;
	}

	return {
		source: { name: originalName, size: (await stat(input)).size, duration },
		video,
		audio,
		zip,
		envelope,
		notes
	};
}
