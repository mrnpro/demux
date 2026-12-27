import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, mkdir, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { MAC_PROJECTS, WINDOWS_HELPER, WINDOWS_HELPER_NAME, WINDOWS_PROJECTS } from '#lib/capcut-help.ts';
import type { CutSettings, Range } from '#lib/silence.ts';
import type { CapcutResult } from '#lib/types.ts';
import template from './capcut-template.json';
import { ASSET_ROOT, run, safeBase, safeName, SplitError, type ProbeStream } from './split.ts';
import { planCuts } from './tighten.ts';

/**
 * Writes a CapCut project: the original video on one track, already cut into
 * one clip per kept stretch, so the pauses are gone but every cut can still be
 * adjusted in CapCut. Nothing is re-encoded.
 *
 * CapCut's project format is private and undocumented. The shapes used here
 * come from capcut-template.json, which was made from a project saved by
 * CapCut 9.4.0 with everything personal removed. If a later CapCut refuses
 * these projects, rebuild that template from a project saved by that version.
 */

/** Where finished projects are kept: assets/capcut/<project name>/ */
export const CAPCUT_ROOT = path.join(ASSET_ROOT, 'capcut');

/**
 * CapCut swaps this for the project folder's real location when it opens a
 * project, so a video stored inside the folder is found wherever the folder
 * ends up, on any computer.
 */
const PROJECT_FOLDER = '##_draftpath_placeholder_0E685133-18CE-45ED-8CB8-2904A212EC80_##';
/** The place inside a project where CapCut itself puts copied media. */
const MEDIA_DIR = 'Resources/local';
const NOTE = 'How to open in CapCut.txt';
const EMPTY_FOLDERS = ['Resources/audioAlg', 'Resources/videoAlg', 'adjust_mask', 'matting', 'qr_upload', 'smart_crop', 'subdraft'];
/** The small linked entries CapCut gives every clip, in the order it lists them. */
const CLIP_EXTRAS = ['speeds', 'placeholder_infos', 'canvases', 'sound_channel_mappings', 'material_colors', 'vocal_separations'] as const;

// ------------------------------------------------------------------- JSON

/**
 * CapCut writes some numbers with a decimal point (1.0, 30.0) and others
 * without. Whether it minds the difference is unknown, so they are written
 * back exactly the way it wrote them: {"$f": 1} becomes 1.0.
 */
type Json = Record<string, any>;
const float = (value: number) => ({ $f: value });

function toJson(value: unknown): string {
	if (value === null || value === undefined) return 'null';
	if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '0';
	if (typeof value !== 'object') return JSON.stringify(value);
	if (Array.isArray(value)) return `[${value.map(toJson).join(',')}]`;
	const object = value as Json;
	if (typeof object.$f === 'number' && Object.keys(object).length === 1) {
		return Number.isInteger(object.$f) ? object.$f.toFixed(1) : String(object.$f);
	}
	return `{${Object.entries(object)
		.map(([key, v]) => `${JSON.stringify(key)}:${toJson(v)}`)
		.join(',')}}`;
}

const blank = <T>(part: T): T => structuredClone(part);
const id = () => randomUUID().toUpperCase();

// ---------------------------------------------------------------- building

export type CapcutSource = {
	/** File name of the video inside the project's media folder */
	fileName: string;
	/** Seconds */
	duration: number;
	width: number;
	height: number;
	fps: number;
	hasAudio: boolean;
};

/** CapCut timelines run at a whole frame rate; use the nearest common one. */
function timelineFps(sourceFps: number): number {
	if (!Number.isFinite(sourceFps) || sourceFps <= 0) return 30;
	return [24, 25, 30, 50, 60].reduce((best, fps) =>
		Math.abs(fps - sourceFps) < Math.abs(best - sourceFps) ? fps : best
	);
}

/**
 * Every file of a CapCut project, as text, keyed by its path inside the
 * project folder. The video itself and the cover image are added separately.
 */
export function buildCapcutProject(name: string, source: CapcutSource, keep: Range[]) {
	const fps = timelineFps(source.fps);
	// CapCut counts time in microseconds; clips are snapped to whole frames.
	const micro = (frames: number) => Math.round((frames * 1e6) / fps);
	const lastFrame = Math.round(source.duration * fps);
	const sourceLength = Math.round(source.duration * 1e6);
	const now = Date.now();
	const mediaPath = `${PROJECT_FOLDER}/${MEDIA_DIR}/${source.fileName}`;
	const mediaId = randomUUID();

	const timeline = blank(template.timeline) as Json;
	const segments: Json[] = [];
	let at = 0; // frames placed on the timeline so far

	for (const range of keep) {
		const from = Math.max(0, Math.round(range.start * fps));
		const to = Math.min(lastFrame, Math.round(range.end * fps));
		if (to <= from) continue;
		const length = micro(at + to - from) - micro(at);

		// CapCut lists the source file once per clip, each with its own small extras.
		const video = { ...blank(template.video), id: id(), duration: sourceLength, path: mediaPath, has_audio: source.hasAudio, width: source.width, height: source.height, material_name: source.fileName, local_material_id: mediaId };
		timeline.materials.videos.push(video);
		const extras = CLIP_EXTRAS.map((kind) => {
			const extra = { ...blank(template.extras[kind]), id: id() };
			timeline.materials[kind].push(extra);
			return extra.id;
		});

		segments.push({
			...blank(template.segment),
			id: id(),
			material_id: video.id,
			extra_material_refs: extras,
			speed: float(1),
			// which part of the video, and where it sits on the timeline
			source_timerange: { start: micro(from), duration: length },
			target_timerange: { start: micro(at), duration: length }
		});
		at += to - from;
	}

	const timelineId = id();
	timeline.id = timelineId;
	timeline.duration = micro(at);
	timeline.fps = float(fps);
	timeline.canvas_config = { ...timeline.canvas_config, width: source.width, height: source.height };
	timeline.tracks = [{ ...blank(template.track), id: id(), segments }];

	const meta = blank(template.meta) as Json;
	meta.draft_id = id();
	meta.draft_name = name;
	meta.tm_draft_create = now * 1000;
	meta.tm_draft_modified = now * 1000;
	meta.tm_duration = timeline.duration;
	meta.draft_materials[0].value = [
		{
			...blank(template.mediaItem),
			id: mediaId,
			file_Path: mediaPath,
			extra_info: source.fileName,
			duration: sourceLength,
			width: source.width,
			height: source.height,
			create_time: Math.floor(now / 1000),
			import_time: Math.floor(now / 1000),
			import_time_ms: now * 1000,
			roughcut_time_range: { duration: sourceLength, start: 0 }
		}
	];

	const project = blank(template.files.project) as Json;
	project.id = id();
	project.main_timeline_id = timelineId;
	project.create_time = project.update_time = now * 1000;
	project.timelines[0] = { ...project.timelines[0], id: timelineId, create_time: now * 1000, update_time: now * 1000 };

	const layout = blank(template.files.timeline_layout) as Json;
	layout.dockItems[0].timelineIds = [timelineId];

	const store = blank(template.files.draft_virtual_store) as Json;
	store.draft_virtual_store[1].value = [{ child_id: mediaId, parent_id: '' }];

	const mapping = blank(template.files.attachment_id_mapping) as Json;
	mapping.id_mapping.mapping = segments.map((s, i) => ({ short_id: String(1000 + i), uuid: s.id }));
	mapping.id_mapping.next_index = 1000 + segments.length;

	const settings = ['[General]', 'cloud_last_modify_platform=mac', `draft_create_time=${Math.floor(now / 1000)}`, `draft_last_edit_time=${Math.floor(now / 1000)}`, 'real_edit_keys=1', 'real_edit_seconds=1', ''].join('\n');

	// CapCut keeps the timeline twice: at the top of the project and under Timelines/<id>/.
	const timelineJson = toJson(timeline);
	const shared = {
		'attachment_pc_common.json': toJson(template.files.attachment_pc_common),
		'common_attachment/attachment_id_mapping.json': toJson(mapping),
		'common_attachment/attachment_pc_timeline.json': toJson(template.files.attachment_pc_timeline)
	};
	const files: Record<string, string> = {
		'draft_info.json': timelineJson,
		'draft_meta_info.json': toJson(meta),
		'draft_agency_config.json': toJson(template.files.draft_agency_config),
		'draft_biz_config.json': '',
		'draft_virtual_store.json': toJson(store),
		'draft_settings': settings,
		'key_value.json': '{}',
		'performance_opt_info.json': toJson(template.files.performance_opt_info),
		'timeline_layout.json': toJson(layout),
		'Timelines/project.json': toJson(project),
		[`Timelines/${timelineId}/draft_info.json`]: timelineJson,
		...shared,
		...Object.fromEntries(Object.entries(shared).map(([file, text]) => [`Timelines/${timelineId}/${file}`, text]))
	};

	return { files, timelineId, clips: segments.length, duration: at / fps };
}

// ------------------------------------------------------------------ on disk

function howToOpen(name: string, videoFile: string, clips: number): string {
	return [
		`${name} - a CapCut project made by Demux`,
		'',
		"WHAT'S INSIDE",
		`  This folder, "${name}", is a CapCut project. Your video is already on the`,
		`  timeline, cut into ${clips} ${clips === 1 ? 'clip' : 'clips'} with the pauses taken out. Nothing was`,
		'  re-encoded, and every cut can still be moved, trimmed or undone in CapCut.',
		'',
		'HOW TO OPEN IT',
		"  1. Open CapCut's projects folder.",
		`       Windows:  double-click "${WINDOWS_HELPER_NAME}" in this folder.`,
		'                 Or press the Windows key + R, paste this line, press Enter:',
		`                   ${WINDOWS_PROJECTS}`,
		'       Mac:      in Finder choose Go > Go to Folder, paste this line, press Return:',
		`                   ${MAC_PROJECTS}`,
		"     If that folder doesn't exist, open CapCut's settings and look for",
		'     "Save to" under Project (or Draft). It shows the folder to use.',
		'',
		`  2. Move this whole folder, "${name}", into it, so that it sits directly`,
		'     beside your other projects.',
		'     On Windows, "Extract All" puts this folder inside a second folder named',
		'     after the zip. Move this inner folder (the one holding draft_info.json',
		'     and this note), not the outer one.',
		'',
		"  3. Go to CapCut's home screen. The project appears there within a few",
		"     seconds. If it doesn't, close CapCut and open it again.",
		'',
		'IF CAPCUT SAYS THE VIDEO IS MISSING',
		'  Relink the media and pick the video stored inside the project folder:',
		`    ${MEDIA_DIR}/${videoFile}`,
		'  One relink fixes every clip, because they all use that one file.',
		'',
		'Made for CapCut 9.4. An older CapCut may ask you to update before it opens this.',
		''
	].join('\r\n');
}

/** Claims a free folder name: name, name-2, name-3 ... */
async function reserveFolder(base: string): Promise<string> {
	await mkdir(CAPCUT_ROOT, { recursive: true });
	for (let n = 1; ; n++) {
		const folder = path.join(CAPCUT_ROOT, n === 1 ? base : `${base}-${n}`);
		try {
			await mkdir(folder);
			return folder;
		} catch (e) {
			if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
		}
	}
}

/** The picture's size as it is shown, allowing for phone videos stored sideways. */
function displaySize(stream: ProbeStream): { width: number; height: number } {
	const width = stream.width ?? 1920;
	const height = stream.height ?? 1080;
	const turned = Number(stream.side_data_list?.find((d) => d.rotation !== undefined)?.rotation ?? stream.tags?.rotate ?? 0);
	return Math.abs(turned) % 180 === 90 ? { width: height, height: width } : { width, height };
}

function frameRate(stream: ProbeStream): number {
	const [num, den] = (stream.avg_frame_rate || stream.r_frame_rate || '').split('/').map(Number);
	return num > 0 && den > 0 ? num / den : 30;
}

/**
 * Finds the pauses in an uploaded file and saves a CapCut project to
 * assets/capcut/<name>/ with the video inside it. `input` is moved into the
 * project, so it no longer exists at its old path afterwards.
 */
export async function exportCapcut(
	input: string,
	originalName: string,
	settings: CutSettings
): Promise<CapcutResult> {
	const plan = await planCuts(input, settings);
	const picture = plan.videoStreams[0];
	if (!picture) {
		throw new SplitError('This file has no picture, so there is nothing to put on a CapCut timeline.');
	}

	const folder = await reserveFolder(safeBase(originalName));
	const name = path.basename(folder);
	try {
		const videoFile = safeName(originalName);
		const built = buildCapcutProject(
			name,
			{ fileName: videoFile, duration: plan.length, ...displaySize(picture), fps: frameRate(picture), hasAudio: true },
			plan.keep
		);

		for (const dir of [...EMPTY_FOLDERS, MEDIA_DIR]) await mkdir(path.join(folder, dir), { recursive: true });
		for (const [file, text] of Object.entries(built.files)) {
			await mkdir(path.dirname(path.join(folder, file)), { recursive: true });
			await writeFile(path.join(folder, file), text);
		}

		// The cover shown on CapCut's home screen: a frame from the first kept stretch.
		const cover = path.join(folder, 'draft_cover.jpg');
		const frameAt = String(Math.min(plan.keep[0].start + 0.5, Math.max(0, plan.length - 0.1)));
		await run(plan.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-ss', frameAt, '-i', input, '-frames:v', '1', '-vf', "scale='min(1280,iw)':-2", '-q:v', '3', cover])
			.then(() => copyFile(cover, path.join(folder, 'Timelines', built.timelineId, 'draft_cover.jpg')))
			.catch(() => {}); // a project without a cover still opens

		// Move the video in last: it is the big one, and it is the upload itself, not a copy.
		const video = path.join(folder, MEDIA_DIR, videoFile);
		await rename(input, video).catch(async (e) => {
			if ((e as NodeJS.ErrnoException).code !== 'EXDEV') throw e;
			await copyFile(input, video); // temp folder is on another disk
		});

		// The note lives inside the project so the zip holds exactly one folder.
		// With two things at the top, unzipping wraps them in an extra folder, and
		// a project nested one level down is invisible to CapCut.
		await writeFile(path.join(folder, NOTE), howToOpen(name, videoFile, built.clips));
		// For Windows: a double-click that opens CapCut's projects folder.
		await writeFile(path.join(folder, WINDOWS_HELPER_NAME), WINDOWS_HELPER);

		const entries = await zipEntries(name);
		return {
			name,
			zip: `/api/capcut?project=${encodeURIComponent(name)}`,
			size: entries.reduce((sum, e) => sum + (e.size ?? 0), 0),
			clips: built.clips,
			removed: Math.max(0, plan.length - built.duration),
			duration: built.duration
		};
	} catch (e) {
		await rm(folder, { recursive: true, force: true });
		throw e;
	}
}

// --------------------------------------------------------------------- zip

export type ZipEntry = { name: string; file?: string; size?: number; modified?: Date };

/**
 * Everything that goes in the download: the project folder and nothing else,
 * empty folders included because CapCut expects them. Returns an empty list if
 * there is no such project.
 */
export async function zipEntries(project: string): Promise<ZipEntry[]> {
	if (!project || project !== path.basename(project) || project.startsWith('.')) return [];
	const root = path.join(CAPCUT_ROOT, project);
	if (!(await stat(root).catch(() => null))?.isDirectory()) return [];

	const entries: ZipEntry[] = [];
	const walk = async (dir: string, prefix: string) => {
		const items = await readdir(dir, { withFileTypes: true });
		if (!items.length) entries.push({ name: `${prefix}/` });
		for (const item of items.sort((a, b) => a.name.localeCompare(b.name))) {
			const full = path.join(dir, item.name);
			if (item.isDirectory()) await walk(full, `${prefix}/${item.name}`);
			else if (item.isFile()) {
				const info = await stat(full);
				entries.push({ name: `${prefix}/${item.name}`, file: full, size: info.size, modified: info.mtime });
			}
		}
	};
	await walk(root, project);
	return entries;
}

/** Opens each file only when the zip reaches it, and closes it if the download stops. */
export async function* zipInputs(entries: ZipEntry[]) {
	for (const entry of entries) {
		if (!entry.file) {
			yield { name: entry.name };
			continue;
		}
		const input = createReadStream(entry.file);
		try {
			yield { name: entry.name, lastModified: entry.modified, size: entry.size, input };
		} finally {
			input.destroy();
		}
	}
}
