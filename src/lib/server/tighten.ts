import { spawn } from 'node:child_process';
import { rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
	HOP,
	findCuts,
	keepRanges,
	totalLength,
	type CutSettings,
	type Range
} from '#lib/silence.ts';
import type { TightenEvent, TightenResult } from '#lib/types.ts';
import { readLevels } from './levels.ts';
import { inspect, reserve, run, safeBase, SplitError, toAsset } from './split.ts';

/** Video encoders in order of preference, with settings that look the same as the source. */
const VIDEO_ENCODERS: [name: string, args: string[]][] = [
	['libx264', ['-preset', 'veryfast', '-crf', '18']],
	['h264_videotoolbox', ['-q:v', '65']],
	['mpeg4', ['-q:v', '3']]
];

let encoder: Promise<[string, string[]]> | undefined;
function pickEncoder(ffmpeg: string) {
	encoder ??= run(ffmpeg, ['-hide_banner', '-encoders']).then((list) => {
		const found = VIDEO_ENCODERS.find(([name]) => new RegExp(`\\s${name}\\s`).test(list));
		return found ?? VIDEO_ENCODERS[VIDEO_ENCODERS.length - 1];
	});
	return encoder;
}

/**
 * The option that hands ffmpeg a filter graph stored in a file. ffmpeg 7
 * introduced `-/filter_complex`; older builds, still common on Linux, only
 * know `-filter_complex_script`.
 */
let graphOption: Promise<string> | undefined;
function pickGraphOption(ffmpeg: string) {
	graphOption ??= run(ffmpeg, ['-version']).then(
		(text) => {
			const major = Number(/ffmpeg version n?(\d+)\./.exec(text)?.[1]);
			return major > 0 && major < 7 ? '-filter_complex_script' : '-/filter_complex';
		},
		() => '-/filter_complex'
	);
	return graphOption;
}

const num = (seconds: number) => String(Math.round(seconds * 1e6) / 1e6);

/**
 * Builds an ffmpeg expression that picks one value per kept stretch, as a
 * balanced tree of if()s. A flat list would be re-read in full for every frame;
 * this needs only a handful of comparisons however many cuts there are.
 */
function perRange(
	keep: Range[],
	time: 't' | 'T',
	leaf: (range: Range, index: number) => string,
	lo = 0,
	hi = keep.length
): string {
	if (hi - lo === 1) return leaf(keep[lo], lo);
	const mid = (lo + hi) >> 1;
	return `if(lt(${time},${num(keep[mid].start)}),${perRange(keep, time, leaf, lo, mid)},${perRange(keep, time, leaf, mid, hi)})`;
}

/**
 * The filter graph that drops the cut stretches from picture and sound alike.
 *
 * Every kept frame is moved earlier by exactly the amount of time cut before
 * it, and both tracks use the same numbers. That is what keeps them in sync:
 * a frame's distance from its sound never changes, whatever the frame rate.
 */
function buildGraph(keep: Range[], hasVideo: boolean, runsToEnd: boolean): string {
	const last = keep.length - 1;
	const inside = (time: 't' | 'T') =>
		perRange(keep, time, (r, i) =>
			// If the file ends on a kept stretch, leave it open so no final frame is lost to rounding.
			i === last && runsToEnd
				? `gte(${time},${num(r.start)})`
				: `gte(${time},${num(r.start)})*lt(${time},${num(r.end)})`
		);

	let cutBefore = 0;
	let previousEnd = 0;
	const shifts = keep.map((r) => {
		cutBefore += r.start - previousEnd;
		previousEnd = r.end;
		return num(cutBefore);
	});
	const shift = perRange(keep, 'T', (_, i) => shifts[i]);

	const chains = [];
	if (hasVideo) {
		chains.push(
			`[0:V:0]select='${inside('t')}',setpts='PTS-(${shift})/TB',scale=trunc(iw/2)*2:trunc(ih/2)*2[v]`
		);
	}
	chains.push(
		// Small audio frames first, so each cut lands within a few milliseconds.
		`[0:a:0]asetnsamples=n=256:p=0,aselect='${inside('t')}',asetpts='PTS-(${shift})/TB',aresample=async=1:first_pts=0[a]`
	);
	return chains.join(';\n');
}

/**
 * Works out which stretches of a file stay and which go. Shared by everything
 * that cuts pauses, so a rebuilt video and a CapCut project agree exactly.
 */
export async function planCuts(input: string, settings: CutSettings, signal?: AbortSignal) {
	const { ffmpeg, videoStreams, audioStreams, duration } = await inspect(input);
	if (!audioStreams.length) {
		throw new SplitError('This file has no sound, so there are no pauses to find.');
	}

	const levels = await readLevels(ffmpeg, input, 0, signal);
	const length = duration ?? levels.length * HOP;
	const cuts = findCuts(levels, settings, length);
	if (!cuts.length) {
		throw new SplitError('No pauses that long were found, so there is nothing to cut.');
	}
	const lastCutEnd = cuts[cuts.length - 1].end;
	const keep = keepRanges(cuts, Math.max(length, lastCutEnd));
	const kept = totalLength(keep);
	if (kept < 0.3) {
		throw new SplitError('Everything is quieter than that setting, so nothing would be left. Cut less.');
	}

	return { ffmpeg, videoStreams, length, cuts, keep, kept, runsToEnd: lastCutEnd < length };
}

/**
 * Cuts the pauses out of a file and writes a new one to assets/trimmed.
 * Picture and sound are cut at the same moments and re-encoded together.
 */
export async function tightenFile(
	input: string,
	originalName: string,
	settings: CutSettings,
	emit: (event: TightenEvent) => void,
	signal: AbortSignal
): Promise<TightenResult> {
	emit({ type: 'phase', phase: 'analysing' });
	const { ffmpeg, videoStreams, length, cuts, keep, kept, runsToEnd } = await planCuts(input, settings, signal);

	const hasVideo = videoStreams.length > 0;
	const graph = path.join(path.dirname(input), 'graph.txt');
	await writeFile(graph, buildGraph(keep, hasVideo, runsToEnd));

	const [codec, codecArgs] = await pickEncoder(ffmpeg);
	const target = await reserve('trimmed', safeBase(originalName), hasVideo ? '.mp4' : '.m4a');
	const args = [
		'-hide_banner', '-loglevel', 'error', '-y',
		'-i', input,
		await pickGraphOption(ffmpeg), graph,
		...(hasVideo
			? ['-map', '[v]', '-c:v', codec, ...codecArgs, '-pix_fmt', 'yuv420p', '-fps_mode', 'vfr']
			: []),
		'-map', '[a]', '-c:a', 'aac', '-b:a', '192k',
		'-movflags', '+faststart',
		'-progress', 'pipe:1', '-nostats', '-stats_period', '0.25',
		target
	];

	emit({ type: 'phase', phase: 'rendering' });
	try {
		await new Promise<void>((resolve, reject) => {
			const child = spawn(ffmpeg, args, { stdio: ['ignore', 'pipe', 'pipe'], signal });
			let err = '';
			let pending = '';
			child.stdout.on('data', (chunk) => {
				pending += chunk;
				const lines = pending.split('\n');
				pending = lines.pop() ?? '';
				for (const line of lines) {
					const done = /^out_time_us=(\d+)/.exec(line);
					if (done) emit({ type: 'progress', value: Math.min(1, Number(done[1]) / 1e6 / kept) });
				}
			});
			child.stderr.on('data', (d) => (err = (err + d).slice(-6000)));
			child.on('error', reject);
			child.on('close', (code) => {
				if (code === 0) return resolve();
				reject(new Error(err.trim().split('\n').slice(-2).join(' ') || `ffmpeg exited with code ${code}`));
			});
		});
	} catch (e) {
		await rm(target, { force: true });
		if (signal.aborted) throw e;
		throw new SplitError(`ffmpeg couldn't rebuild the video. ${e instanceof Error ? e.message : e}`);
	}

	const facts = hasVideo ? ['H.264 + AAC'] : ['AAC'];
	const v = videoStreams[0];
	if (v?.width && v.height) facts.push(`${v.width}×${v.height}`);

	return {
		asset: await toAsset('trimmed', target, facts),
		cuts: cuts.length,
		removed: Math.max(0, length - kept),
		duration: kept
	};
}
