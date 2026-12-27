import type { AudioFormat, SplitResult } from './types.ts';

export type Phase = 'queued' | 'uploading' | 'splitting' | 'done' | 'error';

/** One dropped file and how far along it is. */
export type Job = {
	id: number;
	/** Kept so the same file can be sent again to have its pauses cut */
	file: File;
	name: string;
	size: number;
	format: AudioFormat;
	phase: Phase;
	/** Upload progress, 0..1 */
	progress: number;
	result: SplitResult | null;
	error: string;
};
