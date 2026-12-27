<script lang="ts">
	import { onDestroy } from 'svelte';
	import { formatBytes, formatSpan, formatTime } from '../format.ts';
	import {
		CUTOFF,
		INITIAL_PAUSE,
		PAUSES,
		decodeLevels,
		findCuts,
		speechLevel,
		totalLength,
		type Range
	} from '../silence.ts';
	import type { CapcutResult, Envelope, TightenEvent, TightenResult } from '../types.ts';
	import CapcutFolderHelp from './CapcutFolderHelp.svelte';

	type Props = {
		/** The original file, still held by the page, so it can be sent again to be rebuilt */
		file: File;
		envelope: Envelope;
		duration: number | null;
	};
	let { file, envelope, duration }: Props = $props();
	const uid = $props.id();

	type Phase = 'idle' | 'uploading' | 'analysing' | 'rendering' | 'error';
	let open = $state(false);
	// The slider runs from "only silence" (left) to "mumbling too" (right),
	// which is the opposite direction to the dB cut-off it controls.
	let strength = $state(CUTOFF.min + CUTOFF.max - CUTOFF.initial);
	let minPause = $state(INITIAL_PAUSE);
	let phase = $state<Phase>('idle');
	let progress = $state(0);
	let error = $state('');
	let output = $state<TightenResult | null>(null);
	let capcut = $state<CapcutResult | null>(null);
	// Which of the two results is being made right now
	let making = $state<'video' | 'capcut'>('video');
	let request: XMLHttpRequest | null = null;

	const cutoff = $derived(CUTOFF.min + CUTOFF.max - strength);
	const levels = $derived(decodeLevels(envelope.levels));
	const length = $derived(duration ?? levels.length * envelope.hop);
	const speech = $derived(speechLevel(levels));
	const cuts = $derived(open ? findCuts(levels, { cutoff, minPause }, length) : []);
	const removed = $derived(Math.min(length, totalLength(cuts)));
	const busy = $derived(phase === 'uploading' || phase === 'analysing' || phase === 'rendering');
	const percent = $derived(Math.round(progress * 100));
	const status = $derived(
		phase === 'uploading'
			? `Reading the file ${percent}%`
			: phase === 'analysing'
				? making === 'capcut'
					? 'Building the CapCut project'
					: 'Finding the pauses'
				: `Rebuilding the video ${percent}%`
	);

	// ---- the picture of what will be cut ----

	const HEIGHT = 132;
	let canvas = $state<HTMLCanvasElement>();
	let viewWidth = $state(0);
	// Short clips fill the panel; long ones scroll sideways so pauses stay visible.
	const width = $derived.by(() => {
		if (!viewWidth) return 0;
		const limit = Math.floor(16000 / (window.devicePixelRatio || 1));
		return Math.round(Math.min(limit, Math.max(viewWidth, length * 10)));
	});

	$effect(() => {
		if (canvas && width) draw(canvas, width, levels, cuts, speech, cutoff, length);
	});

	function draw(
		el: HTMLCanvasElement,
		w: number,
		levels: Uint8Array,
		cuts: Range[],
		speech: number,
		cutoff: number,
		length: number
	) {
		const dpr = window.devicePixelRatio || 1;
		el.width = w * dpr;
		el.height = HEIGHT * dpr;
		const g = el.getContext('2d');
		if (!g) return;
		g.scale(dpr, dpr);

		const top = 20; // room for the time labels
		const plot = HEIGHT - top - 2;
		const low = speech - 60;
		const high = speech + 6;
		const rise = (db: number) => Math.min(1, Math.max(0, (db - low) / (high - low))) * plot;
		const x = (seconds: number) => (seconds / length) * w;

		// time marks
		const steps = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800];
		const step = steps.find((s) => x(s) >= 90) ?? 3600;
		g.font = '10px "JetBrains Mono Variable", ui-monospace, monospace';
		g.textBaseline = 'top';
		for (let t = 0; t < length; t += step) {
			g.fillStyle = 'rgba(255,255,255,0.08)';
			g.fillRect(Math.round(x(t)), 0, 1, HEIGHT);
			g.fillStyle = '#6d6c7a';
			g.fillText(formatTime(t), Math.round(x(t)) + 5, 3);
		}

		// the stretches that go
		g.fillStyle = 'rgba(255,138,107,0.13)';
		for (const cut of cuts) g.fillRect(x(cut.start), top, Math.max(1, x(cut.end) - x(cut.start)), plot + 2);

		// loudness bars: lime stays, coral goes
		const bar = 3;
		let c = 0;
		for (let px = 0; px < w; px += bar) {
			const from = Math.floor((px / w) * levels.length);
			const to = Math.max(from + 1, Math.floor(((px + bar) / w) * levels.length));
			let loudest = 120;
			for (let i = from; i < to && i < levels.length; i++) if (levels[i] < loudest) loudest = levels[i];
			const h = Math.max(2, rise(-loudest));
			const middle = ((px + bar / 2) / w) * length;
			while (c < cuts.length && cuts[c].end <= middle) c++;
			g.fillStyle = c < cuts.length && cuts[c].start <= middle ? '#ff8a6b' : '#c9f24d';
			g.fillRect(px, HEIGHT - h, bar - 1, h);
		}

		// the cut-off: anything that stays under this line long enough is a pause
		const y = Math.round(HEIGHT - rise(speech - cutoff)) + 0.5;
		g.strokeStyle = 'rgba(255,255,255,0.7)';
		g.setLineDash([5, 5]);
		g.beginPath();
		g.moveTo(0, y);
		g.lineTo(w, y);
		g.stroke();
	}

	// ---- rebuilding ----

	function fail(message: string) {
		error = message;
		phase = 'error';
	}

	function start() {
		const req = new XMLHttpRequest();
		request = req;
		const query = new URLSearchParams({
			name: file.name,
			cutoff: String(cutoff),
			pause: String(minPause)
		});
		req.open('POST', `/api/tighten?${query}`);
		req.setRequestHeader('content-type', 'application/octet-stream');

		// The reply arrives as one JSON object per line while the work goes on.
		let read = 0;
		let finished = false;
		const drain = () => {
			const text = req.responseText;
			for (let nl = text.indexOf('\n', read); nl !== -1; nl = text.indexOf('\n', read)) {
				const line = text.slice(read, nl).trim();
				read = nl + 1;
				if (line) handle(JSON.parse(line) as TightenEvent);
			}
		};
		const handle = (event: TightenEvent) => {
			if (event.type === 'phase') {
				phase = event.phase;
				progress = 0;
			} else if (event.type === 'progress') {
				progress = event.value;
			} else if (event.type === 'done') {
				finished = true;
				output = event.result;
				phase = 'idle';
			} else {
				finished = true;
				fail(event.message);
			}
		};
		req.upload.onprogress = (e) => {
			if (e.lengthComputable) progress = e.loaded / e.total;
		};
		req.onprogress = () => {
			if (req.status === 200) drain();
		};
		req.onload = () => {
			if (req.status !== 200) {
				let message = `The video couldn't be rebuilt (error ${req.status}).`;
				try {
					message = JSON.parse(req.responseText).message ?? message;
				} catch {
					// keep the generic message
				}
				return fail(message);
			}
			drain();
			if (!finished) fail('The app stopped before the video was finished.');
		};
		req.onerror = () => fail("Couldn't reach the app. Check that it is still running.");
		req.onabort = () => (phase = 'idle');

		making = 'video';
		error = '';
		progress = 0;
		phase = 'uploading';
		req.send(file);
	}

	/** Same cuts, but as an editable CapCut project instead of a finished video. */
	function startCapcut() {
		const req = new XMLHttpRequest();
		request = req;
		const query = new URLSearchParams({
			name: file.name,
			cutoff: String(cutoff),
			pause: String(minPause)
		});
		req.open('POST', `/api/capcut?${query}`);
		req.responseType = 'json';
		req.setRequestHeader('content-type', 'application/octet-stream');
		req.upload.onprogress = (e) => {
			if (e.lengthComputable) progress = e.loaded / e.total;
		};
		req.upload.onload = () => (phase = 'analysing');
		req.onload = () => {
			if (req.status === 200 && req.response) {
				capcut = req.response as CapcutResult;
				phase = 'idle';
			} else {
				fail(req.response?.message ?? `The CapCut project couldn't be built (error ${req.status}).`);
			}
		};
		req.onerror = () => fail("Couldn't reach the app. Check that it is still running.");
		req.onabort = () => (phase = 'idle');

		making = 'capcut';
		error = '';
		progress = 0;
		phase = 'uploading';
		req.send(file);
	}

	function cancel() {
		request?.abort();
	}

	onDestroy(cancel);
</script>

{#if !open}
	<div class="invite">
		<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="6" cy="6.5" r="2.6" /><circle cx="6" cy="17.5" r="2.6" /><path d="M8.2 8 20 18M8.2 16 20 6" /></svg>
		<p>
			<strong>Cut the pauses</strong>
			<span>Take out the silences and quiet mumbling, and get a tighter video with picture and sound still in step.</span>
		</p>
		<button type="button" onclick={() => (open = true)}>Find pauses</button>
	</div>
{:else}
	<section class="panel">
		<header>
			<p class="tag"><b></b>Cut the pauses</p>
			<button class="close" type="button" disabled={busy} onclick={() => (open = false)}>Hide</button>
		</header>

		<div class="scroller" bind:clientWidth={viewWidth}>
			<canvas
				bind:this={canvas}
				style:width="{width}px"
				style:height="{HEIGHT}px"
				aria-label="Loudness of the sound over time. {cuts.length} pauses are marked to be cut."
			></canvas>
		</div>
		<p class="legend mono">
			<span><i class="stays"></i>Stays</span>
			<span><i class="goes"></i>Gets cut</span>
			<span><i class="line"></i>Quieter than this line counts as a pause</span>
		</p>

		<div class="controls">
			<label class="control" for="{uid}-strength">
				<span class="name">What counts as a pause</span>
				<input
					id="{uid}-strength"
					type="range"
					min={CUTOFF.min}
					max={CUTOFF.max}
					step="1"
					bind:value={strength}
					disabled={busy}
					aria-valuetext="{cutoff} dB quieter than normal speech"
				/>
				<span class="ends"><span>Only silence</span><span>Quiet mumbling too</span></span>
			</label>

			<div class="control">
				<span class="name" id="{uid}-pause">Shortest pause to cut</span>
				<div class="segments" role="radiogroup" aria-labelledby="{uid}-pause">
					{#each PAUSES as seconds (seconds)}
						<label class:on={minPause === seconds}>
							<input
								class="sr-only"
								type="radio"
								name="{uid}-pause"
								value={seconds}
								bind:group={minPause}
								disabled={busy}
							/>
							{seconds} s
						</label>
					{/each}
				</div>
			</div>
		</div>

		<div class="action">
			{#if busy}
				<div class="working">
					<p class="mono">{status}</p>
					<div
						class="bar"
						class:unknown={phase === 'analysing'}
						role="progressbar"
						aria-label={status}
						aria-valuemin={0}
						aria-valuemax={100}
						aria-valuenow={phase === 'analysing' ? undefined : percent}
					>
						<i style:width="{percent}%"></i>
					</div>
				</div>
				<button class="ghost" type="button" onclick={cancel}>Cancel</button>
			{:else}
				<p class="summary">
					{#if cuts.length}
						<strong>{cuts.length} {cuts.length === 1 ? 'pause' : 'pauses'}</strong>
						<span class="mono">
							{formatSpan(removed)} shorter<i>·</i>{Math.round((removed / length) * 100)}% of the
							video<i>·</i>new length {formatSpan(length - removed)}
						</span>
					{:else}
						<strong>No pauses that long</strong>
						<span class="mono">Try a shorter pause, or move the slider to the right.</span>
					{/if}
				</p>
				<div class="choices">
					<button class="ghost" type="button" disabled={!cuts.length} onclick={startCapcut}>
						CapCut project
					</button>
					<button class="go" type="button" disabled={!cuts.length} onclick={start}>
						{output ? 'Rebuild with these settings' : 'Cut and rebuild video'}
					</button>
				</div>
			{/if}
		</div>

		{#if phase === 'error'}
			<p class="error">{error}</p>
		{/if}

		{#if output}
			<div class="result">
				<p class="tag both"><b></b>Tightened video<em>{output.cuts} {output.cuts === 1 ? 'pause' : 'pauses'} cut, {formatSpan(output.removed)} shorter</em></p>
				{#key output.asset.url}
					<!-- svelte-ignore a11y_media_has_caption -->
					<video src={output.asset.url} controls playsinline preload="metadata"></video>
				{/key}
				<div class="file">
					<div class="meta">
						<p class="name mono" title={output.asset.name}>{output.asset.name}</p>
						<p class="facts mono">
							{#each output.asset.facts as fact (fact)}<span>{fact}</span>{/each}
							<span>{formatSpan(output.duration)}</span>
							<span>{formatBytes(output.asset.size)}</span>
						</p>
					</div>
					<a class="download" href="{output.asset.url}?download" download={output.asset.name}>
						<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11m0 0-4.5-4.5M12 15l4.5-4.5M5 19h14" /></svg>
						Download
					</a>
				</div>
			</div>
		{/if}

		{#if capcut}
			<div class="result">
				<p class="tag both">
					<b></b>CapCut project<em>{capcut.clips} {capcut.clips === 1 ? 'clip' : 'clips'} on the timeline, {formatSpan(capcut.removed)} shorter</em>
				</p>
				<p class="explain">
					Your original video, cut into clips with the pauses taken out. Nothing was re-encoded, and
					every cut can still be moved or undone in CapCut.
				</p>
				<ol class="steps">
					<li>Download the zip and unzip it. The project is the folder named <code>{capcut.name}</code>.</li>
					<li>
						Open CapCut's projects folder.
						<CapcutFolderHelp />
					</li>
					<li>
						Move the <code>{capcut.name}</code> folder into it, directly beside your other projects. Move the
						one that holds <code>draft_info.json</code>, not a folder around it.
					</li>
					<li>Go to CapCut's home screen. The project appears there within a few seconds.</li>
				</ol>
				<div class="file">
					<div class="meta">
						<p class="name mono" title="{capcut.name} (CapCut project).zip">{capcut.name} (CapCut project).zip</p>
						<p class="facts mono">
							<span>Video included</span>
							<span>{formatSpan(capcut.duration)}</span>
							<span>{formatBytes(capcut.size)}</span>
						</p>
					</div>
					<a class="download" href={capcut.zip} download>
						<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11m0 0-4.5-4.5M12 15l4.5-4.5M5 19h14" /></svg>
						Download
					</a>
				</div>
			</div>
		{/if}
	</section>
{/if}

<style>
	/* ---- closed: an invitation, nothing happens until it's clicked ---- */
	.invite {
		display: flex;
		align-items: center;
		gap: 14px;
		margin-top: 14px;
		padding: 14px 16px;
		border-radius: 16px;
		border: 1px dashed var(--line-2);
	}
	.invite svg {
		flex-shrink: 0;
		width: 24px;
		height: 24px;
		fill: none;
		stroke: var(--cut);
		stroke-width: 1.8;
		stroke-linecap: round;
	}
	.invite p {
		flex: 1;
		min-width: 0;
	}
	.invite strong {
		display: block;
		font-size: 15px;
		font-weight: 600;
	}
	.invite span {
		display: block;
		margin-top: 1px;
		font-size: 13.5px;
		color: var(--muted);
	}
	.invite button,
	.ghost,
	.close {
		flex-shrink: 0;
		padding: 9px 15px;
		border-radius: 11px;
		border: 1px solid var(--line-2);
		background: transparent;
		font-size: 14px;
		font-weight: 600;
		transition:
			background 0.2s,
			border-color 0.2s;
	}
	.invite button:hover,
	.ghost:hover,
	.close:hover:not(:disabled) {
		background: var(--panel-2);
		border-color: #55556a;
	}

	/* ---- open ---- */
	.panel {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 14px;
		margin-top: 14px;
		padding: 16px;
		border-radius: 16px;
		background: var(--cut-dim);
		border: 1px solid rgba(255, 138, 107, 0.26);
		min-width: 0;
	}
	header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
	}
	.tag {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 4px 9px;
		font-size: 13px;
		font-weight: 650;
		letter-spacing: 0.09em;
		text-transform: uppercase;
		color: var(--cut);
	}
	.tag b {
		width: 8px;
		height: 8px;
		border-radius: 2px;
		background: var(--cut);
	}
	.tag em {
		font-style: normal;
		font-weight: 500;
		letter-spacing: 0.02em;
		text-transform: none;
		color: var(--muted);
	}
	.tag.both {
		color: var(--text);
	}
	.tag.both b {
		background: linear-gradient(135deg, var(--video), var(--audio));
	}
	.close {
		padding: 5px 11px;
		font-size: 13px;
		color: var(--muted);
	}
	.close:disabled {
		opacity: 0.4;
		cursor: not-allowed;
	}

	.scroller {
		overflow-x: auto;
		border-radius: 12px;
		background: rgba(0, 0, 0, 0.42);
		border: 1px solid var(--line);
		scrollbar-width: thin;
		scrollbar-color: var(--line-2) transparent;
	}
	canvas {
		display: block;
	}

	.legend {
		display: flex;
		flex-wrap: wrap;
		gap: 6px 18px;
		margin-top: -4px;
		font-size: 11.5px;
		color: var(--muted);
	}
	.legend span {
		display: inline-flex;
		align-items: center;
		gap: 7px;
	}
	.legend i {
		width: 10px;
		height: 10px;
		border-radius: 2px;
	}
	.legend .stays {
		background: var(--audio);
	}
	.legend .goes {
		background: var(--cut);
	}
	.legend .line {
		width: 16px;
		height: 0;
		border-radius: 0;
		border-top: 1.5px dashed rgba(255, 255, 255, 0.7);
	}

	.controls {
		display: grid;
		grid-template-columns: minmax(0, 1.3fr) auto;
		gap: 16px 28px;
		align-items: start;
	}
	.control {
		display: grid;
		gap: 8px;
		min-width: 0;
	}
	.name {
		font-size: 14px;
		font-weight: 600;
	}
	input[type='range'] {
		width: 100%;
		margin: 0;
		accent-color: var(--cut);
		cursor: pointer;
	}
	input[type='range']:disabled {
		cursor: not-allowed;
	}
	.ends {
		display: flex;
		justify-content: space-between;
		gap: 12px;
		font-size: 12.5px;
		color: var(--muted);
	}

	.segments {
		display: inline-flex;
		padding: 4px;
		border-radius: 13px;
		background: rgba(0, 0, 0, 0.32);
		border: 1px solid var(--line);
	}
	.segments label {
		padding: 6px 13px;
		border-radius: 9px;
		font-size: 14px;
		font-weight: 600;
		color: var(--muted);
		cursor: pointer;
		white-space: nowrap;
		transition:
			background 0.2s,
			color 0.2s;
	}
	.segments label:hover {
		color: var(--text);
	}
	.segments label.on {
		background: var(--cut);
		color: #1a0d08;
	}
	.segments label:focus-within {
		outline: 2px solid var(--text);
		outline-offset: 2px;
	}

	.action {
		display: flex;
		align-items: center;
		gap: 12px 16px;
		padding-top: 14px;
		border-top: 1px solid rgba(255, 138, 107, 0.2);
	}
	.summary,
	.working {
		flex: 1;
		min-width: 0;
	}
	.summary strong {
		display: block;
		font-size: 15px;
		font-weight: 600;
	}
	.summary span {
		display: block;
		margin-top: 2px;
		font-size: 11.5px;
		color: var(--muted);
	}
	.summary i,
	.facts span + span::before {
		font-style: normal;
		margin: 0 7px;
		color: var(--faint);
	}
	.facts span + span::before {
		content: '·';
	}

	.choices {
		display: flex;
		flex-wrap: wrap;
		gap: 10px;
		flex-shrink: 0;
	}
	.ghost:disabled {
		opacity: 0.45;
		cursor: not-allowed;
	}

	.go {
		flex-shrink: 0;
		padding: 10px 16px;
		border: 0;
		border-radius: 11px;
		background: var(--cut);
		color: #1a0d08;
		font-size: 14px;
		font-weight: 650;
		transition:
			transform 0.2s var(--ease),
			filter 0.2s;
	}
	.go:hover:not(:disabled) {
		transform: translateY(-1px);
		filter: brightness(1.08);
	}
	.go:disabled {
		background: var(--line-2);
		color: var(--faint);
		cursor: not-allowed;
	}

	.working p {
		font-size: 12.5px;
	}
	.bar {
		height: 4px;
		margin-top: 8px;
		border-radius: 4px;
		background: rgba(0, 0, 0, 0.4);
		overflow: hidden;
	}
	.bar i {
		display: block;
		height: 100%;
		border-radius: 4px;
		background: var(--cut);
		transition: width 0.25s linear;
	}
	.bar.unknown i {
		width: 30% !important;
		animation: slide 1.1s ease-in-out infinite alternate;
	}

	.error {
		padding: 12px 14px;
		border-radius: 12px;
		background: rgba(255, 128, 128, 0.09);
		border: 1px solid rgba(255, 128, 128, 0.28);
		color: #ffc2c2;
		font-size: 14px;
		overflow-wrap: anywhere;
	}

	/* ---- the new video ---- */
	.result {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 14px;
		padding: 16px;
		border-radius: 14px;
		border: 1px solid transparent;
		background:
			linear-gradient(var(--panel), var(--panel)) padding-box,
			linear-gradient(100deg, rgba(157, 140, 255, 0.6), rgba(201, 242, 77, 0.5)) border-box;
	}
	.explain {
		font-size: 14.5px;
		color: var(--muted);
	}
	.steps {
		display: grid;
		gap: 6px;
		margin: 0;
		padding-left: 22px;
		font-size: 14.5px;
	}
	.steps li::marker {
		color: var(--faint);
		font-family: var(--mono);
		font-size: 12px;
	}
	.steps code {
		padding: 1px 6px;
		border-radius: 6px;
		background: rgba(255, 255, 255, 0.07);
		font-size: 12.5px;
		overflow-wrap: anywhere;
	}

	video {
		display: block;
		width: 100%;
		aspect-ratio: 16 / 9;
		max-height: 420px;
		border-radius: 12px;
		background: #000;
	}
	.file {
		display: flex;
		align-items: center;
		gap: 12px;
	}
	.meta {
		flex: 1;
		min-width: 0;
	}
	.file .name {
		font-size: 13px;
		font-weight: 400;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.facts {
		display: flex;
		flex-wrap: wrap;
		gap: 4px 0;
		margin-top: 3px;
		font-size: 11.5px;
		color: var(--muted);
	}
	.download {
		display: inline-flex;
		align-items: center;
		gap: 7px;
		flex-shrink: 0;
		padding: 9px 14px 9px 11px;
		border-radius: 11px;
		background: linear-gradient(100deg, var(--video), var(--audio));
		color: #0d0d12;
		font-size: 14px;
		font-weight: 650;
		text-decoration: none;
		transition:
			transform 0.2s var(--ease),
			filter 0.2s;
	}
	.download:hover {
		transform: translateY(-1px);
		filter: brightness(1.08);
	}
	.download svg {
		width: 17px;
		height: 17px;
		fill: none;
		stroke: currentColor;
		stroke-width: 2.3;
		stroke-linecap: round;
		stroke-linejoin: round;
	}

	@keyframes slide {
		from {
			transform: translateX(0);
		}
		to {
			transform: translateX(233%);
		}
	}

	@media (max-width: 760px) {
		.controls {
			grid-template-columns: minmax(0, 1fr);
		}
	}
	@media (max-width: 520px) {
		.invite,
		.action,
		.file,
		.choices {
			flex-direction: column;
			align-items: stretch;
		}
		.invite svg {
			display: none;
		}
		.download {
			justify-content: center;
		}
	}
</style>
