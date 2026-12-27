/**
 * Finding pauses from loudness alone.
 *
 * The sound is measured in 20 ms slices. Each slice is stored as one byte:
 * how many dB below full scale it is (0 = as loud as possible, 120 = digital
 * silence). Nothing here knows about words, so it works in any language.
 *
 * This file runs in the browser (to preview the cuts) and on the server (to
 * make them), so both always agree.
 */

/** Length of one loudness slice, in seconds. */
export const HOP = 0.02;
/** The byte value used for digital silence. */
export const QUIETEST = 120;

export type CutSettings = {
	/** How far below normal speaking level a sound must be to count as a pause, in dB. Lower cuts more. */
	cutoff: number;
	/** The shortest pause worth cutting, in seconds. */
	minPause: number;
};

/** 40 = only real silence, 12 = quiet mumbling is cut too. */
export const CUTOFF = { min: 12, max: 40, initial: 30 };
export const PAUSES = [0.3, 0.5, 1, 2];
export const INITIAL_PAUSE = 0.5;

export type Range = { start: number; end: number };

/** Speech is never clipped right at its edge: this much is kept on each side. */
const PAD = 0.1;
/** A louder moment shorter than this is a click or a bump, not a word. */
const BLIP = 0.08;
/** Slices quieter than this are ignored when working out how loud speech is. */
const NOISE_FLOOR = 70;

export function decodeLevels(base64: string): Uint8Array {
	const text = atob(base64);
	const levels = new Uint8Array(text.length);
	for (let i = 0; i < text.length; i++) levels[i] = text.charCodeAt(i);
	return levels;
}

/**
 * The level normal speech sits at, in dB (a negative number): louder than 95%
 * of everything that isn't dead silence.
 */
export function speechLevel(levels: Uint8Array): number {
	const counts = new Uint32Array(QUIETEST + 1);
	let heard = 0;
	for (const q of levels) {
		if (q < NOISE_FLOOR) {
			counts[q]++;
			heard++;
		}
	}
	if (!heard) return -NOISE_FLOOR;
	let louder = 0;
	for (let q = 0; q <= QUIETEST; q++) {
		louder += counts[q];
		if (louder >= heard * 0.05) return -q;
	}
	return -NOISE_FLOOR;
}

/**
 * The stretches to remove: everywhere the sound stays below the cut-off for at
 * least `minPause`. `duration` is the length of the whole file, so a quiet
 * ending is cut right to the end even if the picture runs longer than the sound.
 */
export function findCuts(levels: Uint8Array, settings: CutSettings, duration: number): Range[] {
	const n = levels.length;
	const limit = settings.cutoff - speechLevel(levels); // as a byte: larger = quieter
	const quiet = new Uint8Array(n);
	for (let i = 0; i < n; i++) quiet[i] = levels[i] > limit ? 1 : 0;

	// A click in the middle of a pause shouldn't split it in two.
	const blip = Math.round(BLIP / HOP);
	for (let i = 0; i < n; ) {
		if (quiet[i]) {
			i++;
			continue;
		}
		let j = i;
		while (j < n && !quiet[j]) j++;
		if (j - i < blip) quiet.fill(1, i, j);
		i = j;
	}

	const cuts: Range[] = [];
	const end = Math.max(duration, n * HOP);
	for (let i = 0; i < n; ) {
		if (!quiet[i]) {
			i++;
			continue;
		}
		let j = i;
		while (j < n && quiet[j]) j++;
		if ((j - i) * HOP >= settings.minPause) {
			const from = i === 0 ? 0 : i * HOP + PAD;
			const to = j === n ? end : j * HOP - PAD;
			if (to - from >= 0.1) cuts.push({ start: round(from), end: round(to) });
		}
		i = j;
	}
	return cuts;
}

/** The stretches that stay, in order: everything between the cuts. */
export function keepRanges(cuts: Range[], duration: number): Range[] {
	const keep: Range[] = [];
	let at = 0;
	for (const cut of cuts) {
		if (cut.start > at) keep.push({ start: at, end: cut.start });
		at = cut.end;
	}
	if (duration > at) keep.push({ start: at, end: duration });
	return keep;
}

export function totalLength(ranges: Range[]): number {
	return ranges.reduce((sum, r) => sum + (r.end - r.start), 0);
}

function round(seconds: number): number {
	return Math.round(seconds * 1000) / 1000;
}
