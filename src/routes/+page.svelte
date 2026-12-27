<script lang="ts">
	import { flip } from 'svelte/animate';
	import { fly } from 'svelte/transition';
	import JobCard from '#lib/components/JobCard.svelte';
	import SplitArt from '#lib/components/SplitArt.svelte';
	import type { Job } from '#lib/jobs.ts';
	import type { AudioFormat, SplitResult } from '#lib/types.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const FORMATS: { id: AudioFormat; label: string; hint: string }[] = [
		{ id: 'original', label: 'Original', hint: 'An exact copy of the sound track. Fastest, and no quality is lost.' },
		{ id: 'mp3', label: 'MP3', hint: 'Re-encoded at high quality. Plays on anything.' },
		{ id: 'wav', label: 'WAV', hint: 'Uncompressed 16-bit. Large files, best for editing.' },
		{ id: 'm4a', label: 'M4A', hint: 'Re-encoded as AAC at 192 kbps. Small and widely supported.' }
	];

	let jobs = $state<Job[]>([]);
	let format = $state<AudioFormat>('original');
	let dragDepth = $state(0);
	let folderOpened = $state(false);

	const dragging = $derived(dragDepth > 0);
	// Opened from another device, the work still happens on the computer running the app.
	const here = $derived(
		data.inDocker ? 'Docker' : data.onThisComputer ? 'this computer' : 'the host computer'
	);
	const hint = $derived(FORMATS.find((f) => f.id === format)?.hint ?? '');

	// Files are split one at a time, in the order they were dropped.
	const waiting: { id: number; file: File }[] = [];
	let busy = false;
	let nextId = 1;

	function add(files: Iterable<File> | null | undefined) {
		for (const file of files ?? []) {
			const id = nextId++;
			jobs.unshift({
				id,
				file,
				name: file.name,
				size: file.size,
				format,
				phase: 'queued',
				progress: 0,
				result: null,
				error: ''
			});
			waiting.push({ id, file });
		}
		void drain();
	}

	async function drain() {
		if (busy) return;
		busy = true;
		while (waiting.length) {
			const { id, file } = waiting.shift()!;
			const job = jobs.find((j) => j.id === id);
			if (!job) continue; // removed while it was waiting
			job.phase = 'uploading';
			try {
				job.result = await send(file, job);
				job.phase = 'done';
			} catch (e) {
				job.error = e instanceof Error ? e.message : String(e);
				job.phase = 'error';
			}
		}
		busy = false;
	}

	function send(file: File, job: Job): Promise<SplitResult> {
		return new Promise((resolve, reject) => {
			const xhr = new XMLHttpRequest();
			const query = new URLSearchParams({ name: file.name, audio: job.format });
			xhr.open('POST', `/api/split?${query}`);
			xhr.responseType = 'json';
			xhr.setRequestHeader('content-type', 'application/octet-stream');
			xhr.upload.onprogress = (e) => {
				if (e.lengthComputable) job.progress = e.loaded / e.total;
			};
			xhr.upload.onload = () => {
				job.progress = 1;
				job.phase = 'splitting';
			};
			xhr.onload = () => {
				if (xhr.status >= 200 && xhr.status < 300 && xhr.response) resolve(xhr.response);
				else reject(new Error(xhr.response?.message ?? `The split failed (error ${xhr.status}).`));
			};
			xhr.onerror = () => reject(new Error("Couldn't reach the app. Check that it is still running."));
			xhr.send(file);
		});
	}

	function remove(id: number) {
		jobs = jobs.filter((j) => j.id !== id);
	}

	function onpick(e: Event & { currentTarget: HTMLInputElement }) {
		add(e.currentTarget.files);
		e.currentTarget.value = '';
	}

	// The whole window is the drop target, so a near miss still works.
	const carriesFiles = (e: DragEvent) => e.dataTransfer?.types.includes('Files') ?? false;

	function ondragenter(e: DragEvent) {
		if (!carriesFiles(e)) return;
		e.preventDefault();
		dragDepth++;
	}
	function ondragover(e: DragEvent) {
		if (!carriesFiles(e)) return;
		e.preventDefault();
		if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
	}
	function ondragleave(e: DragEvent) {
		if (carriesFiles(e)) dragDepth = Math.max(0, dragDepth - 1);
	}
	function ondrop(e: DragEvent) {
		if (!carriesFiles(e)) return;
		e.preventDefault();
		dragDepth = 0;
		add(e.dataTransfer?.files);
	}

	async function openFolder() {
		await fetch('/api/reveal', { method: 'POST' });
		folderOpened = true;
		setTimeout(() => (folderOpened = false), 2000);
	}
</script>

<svelte:window {ondragenter} {ondragover} {ondragleave} {ondrop} />

<svelte:head>
	<title>Demux · split video and audio</title>
</svelte:head>

<div class="shell">
	<header class="top">
		<div class="brand">
			<svg viewBox="0 0 32 32" aria-hidden="true">
				<path class="stem" d="M3 16h8" />
				<path class="v" d="M11 16c6 0 5-8 11-8h7" />
				<path class="a" d="M11 16c6 0 5 8 11 8h7" />
			</svg>
			demux
		</div>
		<p class="pill mono" class:off={!data.ffmpegReady}>
			<b></b>{data.ffmpegReady ? `ffmpeg ready · runs ${data.inDocker ? 'in' : 'on'} ${here}` : 'ffmpeg not found'}
		</p>
	</header>

	<section class="hero">
		<h1>One file in.<br /><span class="v">Picture</span> and <span class="a">sound</span> out.</h1>
		<p>
			Drop a video and get two files back: the picture with no sound, and the sound on its own.
			Tracks are copied rather than re-encoded, so nothing is lost and nothing leaves {data.onThisComputer
				? 'this computer'
				: 'your network'}.
		</p>
	</section>

	{#if !data.ffmpegReady}
		<div class="warning" role="alert">
			<strong>ffmpeg isn't installed, so nothing can be split yet.</strong>
			Install it with <code>brew install ffmpeg</code>, then reload this page.
		</div>
	{/if}

	<label class="drop" class:dragging>
		<input
			class="sr-only"
			type="file"
			multiple
			accept="video/*,audio/*,.mkv,.mov,.avi,.ts,.flv,.webm,.m4v"
			onchange={onpick}
		/>
		<SplitArt active={dragging} />
		<strong>{dragging ? 'Let go to split it' : 'Drop a video here'}</strong>
		<span class="or">or <span class="choose">Choose files</span></span>
	</label>

	<div class="format">
		<span class="label" id="format-label">Save the sound as</span>
		<div class="segments" role="radiogroup" aria-labelledby="format-label">
			{#each FORMATS as option (option.id)}
				<label class:on={format === option.id}>
					<input class="sr-only" type="radio" name="format" value={option.id} bind:group={format} />
					{option.label}
				</label>
			{/each}
		</div>
		<p class="hint">{hint}</p>
	</div>

	{#if jobs.length}
		<section class="jobs" aria-label="Your splits">
			{#each jobs as job (job.id)}
				<div animate:flip={{ duration: 350 }} in:fly={{ y: 18, duration: 420 }}>
					<JobCard {job} onremove={() => remove(job.id)} />
				</div>
			{/each}
		</section>
	{/if}

	<footer>
		{#if data.inDocker}
			<p>Results are kept inside Docker, in its data volume. Download them from this page.</p>
		{:else}
			<p>
				Saved to <code class="v">assets/video</code>, <code class="a">assets/audio</code>,
				<code class="c">assets/trimmed</code> and <code>assets/capcut</code>
			</p>
		{/if}
		{#if data.inDocker}
			<!-- No folder button: a container can't open a window on the computer it runs on. -->
		{:else if data.onThisComputer}
			<button type="button" onclick={openFolder}>
				<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3.5 7.5a2 2 0 0 1 2-2h3.6l2 2.2h7.4a2 2 0 0 1 2 2v7.8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2Z" /></svg>
				{folderOpened ? 'Opened' : 'Open folder'}
			</button>
		{:else}
			<span>on the host computer</span>
		{/if}
	</footer>
</div>

<style>
	.shell {
		width: min(100%, 1040px);
		margin: 0 auto;
		padding: 28px 24px 56px;
	}

	/* ---- top bar ---- */
	.top {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 16px;
	}
	.brand {
		display: flex;
		align-items: center;
		gap: 10px;
		font-size: 22px;
		font-weight: 700;
		letter-spacing: -0.03em;
	}
	.brand svg {
		width: 30px;
		height: 30px;
		fill: none;
		stroke-width: 3.4;
		stroke-linecap: round;
	}
	.brand .stem {
		stroke: var(--text);
	}
	.brand .v {
		stroke: var(--video);
	}
	.brand .a {
		stroke: var(--audio);
	}

	.pill {
		display: inline-flex;
		align-items: center;
		gap: 9px;
		padding: 7px 13px;
		border-radius: 999px;
		border: 1px solid var(--line);
		background: rgba(18, 18, 23, 0.7);
		font-size: 12px;
		color: var(--muted);
	}
	.pill b {
		width: 7px;
		height: 7px;
		border-radius: 50%;
		background: var(--audio);
		box-shadow: 0 0 0 4px var(--audio-dim);
	}
	.pill.off b {
		background: var(--danger);
		box-shadow: 0 0 0 4px rgba(255, 128, 128, 0.15);
	}

	/* ---- hero ---- */
	.hero {
		margin: 72px 0 40px;
	}
	h1 {
		font-size: clamp(42px, 8.2vw, 88px);
		font-weight: 700;
		font-stretch: 88%;
		line-height: 0.96;
		letter-spacing: -0.04em;
		text-wrap: balance;
	}
	h1 .v {
		color: var(--video);
	}
	h1 .a {
		color: var(--audio);
	}
	.hero p {
		max-width: 56ch;
		margin-top: 22px;
		font-size: 18px;
		color: var(--muted);
		text-wrap: pretty;
	}

	.warning {
		margin-bottom: 20px;
		padding: 14px 18px;
		border-radius: 14px;
		border: 1px solid rgba(255, 128, 128, 0.32);
		background: rgba(255, 128, 128, 0.08);
		color: #ffc9c9;
	}
	.warning strong {
		display: block;
		color: #fff;
	}
	.warning code {
		padding: 2px 7px;
		border-radius: 6px;
		background: rgba(0, 0, 0, 0.4);
		font-size: 14px;
	}

	/* ---- drop zone ---- */
	.drop {
		display: grid;
		justify-items: center;
		gap: 6px;
		padding: 40px 24px 36px;
		border-radius: 28px;
		border: 1.5px dashed var(--line-2);
		background:
			radial-gradient(520px 200px at 50% 0%, rgba(255, 255, 255, 0.045), transparent 70%),
			rgba(18, 18, 23, 0.72);
		cursor: pointer;
		text-align: center;
		transition:
			border-color 0.25s,
			transform 0.4s var(--ease),
			box-shadow 0.4s;
	}
	.drop:hover {
		border-color: #5a5a6e;
	}
	.drop:focus-within {
		outline: 2px solid var(--text);
		outline-offset: 4px;
	}
	.drop.dragging {
		border: 1.5px solid transparent;
		background:
			linear-gradient(#14141a, #14141a) padding-box,
			linear-gradient(115deg, var(--video), var(--audio)) border-box;
		transform: scale(1.012);
		box-shadow:
			-30px 0 90px -40px rgba(157, 140, 255, 0.7),
			30px 0 90px -40px rgba(201, 242, 77, 0.5);
	}
	.drop strong {
		margin-top: 18px;
		font-size: 26px;
		font-weight: 650;
		letter-spacing: -0.02em;
	}
	.or {
		display: flex;
		align-items: center;
		gap: 10px;
		margin-top: 6px;
		color: var(--muted);
	}
	.choose {
		padding: 8px 16px;
		border-radius: 999px;
		background: var(--text);
		color: #0c0c10;
		font-weight: 650;
		font-size: 15px;
		transition: transform 0.2s var(--ease);
	}
	.drop:hover .choose {
		transform: translateY(-1px);
	}

	/* ---- sound format ---- */
	.format {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 12px 16px;
		margin-top: 20px;
	}
	.label {
		font-size: 14px;
		color: var(--muted);
	}
	.segments {
		display: inline-flex;
		padding: 4px;
		border-radius: 14px;
		background: var(--panel);
		border: 1px solid var(--line);
	}
	.segments label {
		padding: 7px 15px;
		border-radius: 10px;
		font-size: 14px;
		font-weight: 600;
		color: var(--muted);
		cursor: pointer;
		transition:
			background 0.2s,
			color 0.2s;
	}
	.segments label:hover {
		color: var(--text);
	}
	.segments label.on {
		background: var(--audio);
		color: #10130a;
	}
	.segments label:focus-within {
		outline: 2px solid var(--text);
		outline-offset: 2px;
	}
	.hint {
		flex: 1;
		min-width: 240px;
		font-size: 14px;
		color: var(--faint);
	}

	/* ---- results ---- */
	.jobs {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 16px;
		margin-top: 40px;
	}

	footer {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 12px 20px;
		margin-top: 48px;
		padding-top: 20px;
		border-top: 1px solid var(--line);
		font-size: 14px;
		color: var(--muted);
	}
	footer code {
		font-size: 13px;
	}
	footer code.v {
		color: var(--video);
	}
	footer code.a {
		color: var(--audio);
	}
	footer code.c {
		color: var(--cut);
	}
	footer button {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		padding: 8px 14px;
		border-radius: 11px;
		border: 1px solid var(--line-2);
		background: transparent;
		font-size: 14px;
		font-weight: 600;
		transition:
			background 0.2s,
			border-color 0.2s;
	}
	footer button:hover {
		background: var(--panel-2);
		border-color: #55556a;
	}
	footer svg {
		width: 17px;
		height: 17px;
		fill: none;
		stroke: currentColor;
		stroke-width: 1.8;
		stroke-linejoin: round;
	}

	@media (max-width: 640px) {
		.shell {
			padding: 20px 16px 40px;
		}
		.hero {
			margin: 44px 0 28px;
		}
		.hero p {
			font-size: 16px;
		}
		.pill {
			font-size: 11px;
		}
		.drop {
			padding: 28px 16px;
		}
		.drop strong {
			font-size: 22px;
		}
	}
</style>
