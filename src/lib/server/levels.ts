import { spawn } from 'node:child_process';
import { HOP, QUIETEST } from '#lib/silence.ts';

const RATE = 16000;
const WINDOW = Math.round(RATE * HOP); // samples in one 20 ms slice

/**
 * Measures how loud one audio track is, slice by slice (see silence.ts for the
 * format). The track is padded so that slice 0 lines up with the start of the
 * file, even if the sound starts a little after the picture.
 */
export function readLevels(
	ffmpeg: string,
	file: string,
	track: number,
	signal?: AbortSignal
): Promise<Uint8Array> {
	return new Promise((resolve, reject) => {
		const child = spawn(
			ffmpeg,
			[
				'-v', 'error', '-i', file, '-map', `0:a:${track}`,
				'-af', `aresample=${RATE}:async=1:first_pts=0`,
				'-ac', '1', '-f', 's16le', '-'
			],
			{ stdio: ['ignore', 'pipe', 'ignore'], signal }
		);

		const levels: number[] = [];
		let sum = 0;
		let count = 0;
		let carry: Buffer | null = null;
		const flush = () => {
			const db = 10 * Math.log10(sum / count + 1e-12);
			levels.push(Math.min(QUIETEST, Math.max(0, Math.round(-db))));
			sum = 0;
			count = 0;
		};

		child.stdout.on('data', (chunk: Buffer) => {
			const data = carry ? Buffer.concat([carry, chunk]) : chunk;
			const usable = data.length - (data.length % 2);
			for (let i = 0; i < usable; i += 2) {
				const v = data.readInt16LE(i) / 32768;
				sum += v * v;
				if (++count === WINDOW) flush();
			}
			carry = usable < data.length ? data.subarray(usable) : null;
		});
		child.on('error', reject);
		child.on('close', () => {
			if (count >= WINDOW / 2) flush();
			resolve(Uint8Array.from(levels));
		});
	});
}

/** A fixed number of bars for the small waveform, each 0..1, loudest bar = 1. */
export function peaksFromLevels(levels: Uint8Array, bars = 160): number[] {
	if (!levels.length) return [];
	const n = Math.min(bars, levels.length);
	const out: number[] = [];
	for (let b = 0; b < n; b++) {
		const from = Math.floor((b * levels.length) / n);
		const to = Math.max(from + 1, Math.floor(((b + 1) * levels.length) / n));
		let loudest = QUIETEST;
		for (let i = from; i < to; i++) if (levels[i] < loudest) loudest = levels[i];
		out.push(10 ** (-loudest / 20));
	}
	const top = out.reduce((a, b) => Math.max(a, b), 1e-6);
	return out.map((v) => Math.round((v / top) * 1000) / 1000);
}

export function encodeLevels(levels: Uint8Array): string {
	return Buffer.from(levels).toString('base64');
}
