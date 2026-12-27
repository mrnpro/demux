export const AUDIO_FORMATS = ['original', 'mp3', 'wav', 'm4a'] as const;
export type AudioFormat = (typeof AUDIO_FORMATS)[number];

/** The folders inside assets/. "trimmed" holds videos with the pauses cut out. */
export const KINDS = ['video', 'audio', 'trimmed'] as const;
export type Kind = (typeof KINDS)[number];

export type Asset = {
	kind: Kind;
	/** File name inside assets/<kind>/ */
	name: string;
	/** Where the browser can stream or download it */
	url: string;
	size: number;
	/** Short facts about the track, e.g. ["H.264", "1920×1080"] */
	facts: string[];
	/** Loudness bars for audio, each 0..1. Empty for video. */
	peaks: number[];
};

/** Loudness of the first audio track over time; see silence.ts for the format. */
export type Envelope = {
	/** Seconds per slice */
	hop: number;
	/** One byte per slice, base64 encoded */
	levels: string;
};

export type SplitResult = {
	source: { name: string; size: number; duration: number | null };
	video: Asset | null;
	audio: Asset[];
	/** One download with every saved track in it; null when there is only one track. */
	zip: string | null;
	/** Lets the page preview where pauses would be cut; null when there is no sound. */
	envelope: Envelope | null;
	notes: string[];
};

export type TightenResult = {
	asset: Asset;
	/** How many pauses were removed */
	cuts: number;
	/** Seconds removed */
	removed: number;
	/** Length of the new file, in seconds */
	duration: number;
};

/** What /api/tighten streams back, one JSON object per line. */
export type TightenEvent =
	| { type: 'phase'; phase: 'analysing' | 'rendering' }
	| { type: 'progress'; value: number }
	| { type: 'done'; result: TightenResult }
	| { type: 'error'; message: string };

/** A CapCut project with the pauses already cut, saved in assets/capcut/<name>/. */
export type CapcutResult = {
	/** The project's name, which is also its folder name */
	name: string;
	/** Download link for the whole project as a zip */
	zip: string;
	/** Size of that zip's contents in bytes (nearly all of it is the video) */
	size: number;
	/** How many clips are on the timeline */
	clips: number;
	/** Seconds removed */
	removed: number;
	/** Length of the timeline, in seconds */
	duration: number;
};
