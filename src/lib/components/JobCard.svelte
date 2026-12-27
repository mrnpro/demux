<script lang="ts">
	import { formatBytes, formatTime } from '../format.ts';
	import type { Job } from '../jobs.ts';
	import type { Asset } from '../types.ts';
	import TightenPanel from './TightenPanel.svelte';
	import Waveform from './Waveform.svelte';

	let { job, onremove }: { job: Job; onremove: () => void } = $props();

	let videoFailed = $state(false);

	const working = $derived(job.phase !== 'done' && job.phase !== 'error');
	const percent = $derived(Math.round(job.progress * 100));
	const duration = $derived(job.result?.source.duration ?? null);
	const status = $derived(
		{
			queued: 'Waiting',
			uploading: `Reading ${percent}%`,
			splitting: 'Splitting',
			done: 'Split',
			error: 'Failed'
		}[job.phase]
	);
</script>

{#snippet file(asset: Asset)}
	<div class="file">
		<div class="meta">
			<p class="name mono" title={asset.name}>{asset.name}</p>
			<p class="facts mono">
				{#each asset.facts as fact (fact)}<span>{fact}</span>{/each}
				<span>{formatBytes(asset.size)}</span>
			</p>
		</div>
		<a class="download" href="{asset.url}?download" download={asset.name}>
			<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11m0 0-4.5-4.5M12 15l4.5-4.5M5 19h14" /></svg>
			Download
		</a>
	</div>
{/snippet}

<article class="card" data-phase={job.phase}>
	<header>
		<div class="title">
			<h2 title={job.name}>{job.name}</h2>
			<p class="mono">
				{formatBytes(job.size)}{#if duration}<i>·</i>{formatTime(duration)}{/if}
			</p>
		</div>
		<span class="status mono" data-phase={job.phase}>
			{#if job.phase === 'done'}
				<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>
			{:else if working}
				<b></b>
			{/if}
			{status}
		</span>
		<button class="close" type="button" aria-label="Remove {job.name} from this list" onclick={onremove}>
			<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
		</button>
	</header>

	{#if working}
		<!-- One bar while the file is read; it forks into two lanes while ffmpeg splits it. -->
		<div
			class="meter"
			class:split={job.phase === 'splitting'}
			role="progressbar"
			aria-label={status}
			aria-valuemin={0}
			aria-valuemax={100}
			aria-valuenow={job.phase === 'splitting' ? undefined : percent}
		>
			<span class="lane v"><i style:width="{percent}%"></i></span>
			<span class="lane a"><i style:width="{percent}%"></i></span>
		</div>
	{:else if job.phase === 'error'}
		<p class="error">{job.error}</p>
	{:else if job.result}
		{@const result = job.result}
		<div class="tracks" class:solo={!result.video || !result.audio.length}>
			{#if result.video}
				<section class="track v">
					<p class="tag"><b></b>Picture<em>no sound</em></p>
					{#if videoFailed}
						<div class="nopreview">
							<p>This browser can't play this format, but the saved file is fine.</p>
						</div>
					{:else}
						<!-- svelte-ignore a11y_media_has_caption -->
						<video
							src={result.video.url}
							controls
							playsinline
							muted
							preload="metadata"
							onerror={() => (videoFailed = true)}
						></video>
					{/if}
					{@render file(result.video)}
				</section>
			{/if}

			{#if result.audio.length}
				<div class="sound">
					{#each result.audio as track, i (track.url)}
						<section class="track a">
							<p class="tag">
								<b></b>Sound{#if result.audio.length > 1}<em>track {i + 1}</em>{/if}
							</p>
							<Waveform src={track.url} peaks={track.peaks} fallbackDuration={duration} />
							{@render file(track)}
						</section>
					{/each}
				</div>
			{/if}
		</div>

		{#if result.zip}
			{@const count = (result.video ? 1 : 0) + result.audio.length}
			{@const total = (result.video?.size ?? 0) + result.audio.reduce((sum, a) => sum + a.size, 0)}
			<div class="bundle">
				<p>
					<strong>{count === 2 ? 'Picture and sound together' : `All ${count} tracks together`}</strong>
					<span class="mono">One zip<i>·</i>{formatBytes(total)}<i>·</i>video and audio folders inside</span>
				</p>
				<a class="zip" href={result.zip} download>
					<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7.5 12 4l8 3.5v9L12 20l-8-3.5ZM4 7.5l8 3.5 8-3.5M12 11v9" /></svg>
					{count === 2 ? 'Download both' : 'Download all'}
				</a>
			</div>
		{/if}

		{#if result.envelope}
			<TightenPanel file={job.file} envelope={result.envelope} {duration} />
		{/if}

		{#each result.notes as note (note)}
			<p class="note">{note}</p>
		{/each}
	{/if}
</article>

<style>
	.card {
		padding: 22px;
		border-radius: var(--radius);
		background: linear-gradient(180deg, rgba(255, 255, 255, 0.035), transparent 120px), var(--panel);
		border: 1px solid var(--line);
		box-shadow: 0 24px 60px -30px rgba(0, 0, 0, 0.8);
	}

	header {
		display: flex;
		align-items: center;
		gap: 14px;
	}
	.title {
		flex: 1;
		min-width: 0;
	}
	h2 {
		font-size: 18px;
		font-weight: 600;
		letter-spacing: -0.01em;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.title p {
		margin-top: 2px;
		font-size: 12px;
		color: var(--muted);
	}
	.title i {
		font-style: normal;
		margin: 0 8px;
		color: var(--faint);
	}

	.status {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		flex-shrink: 0;
		padding: 6px 12px;
		border-radius: 999px;
		border: 1px solid var(--line-2);
		font-size: 12px;
		color: var(--muted);
		white-space: nowrap;
	}
	.status svg {
		width: 14px;
		height: 14px;
		fill: none;
		stroke: currentColor;
		stroke-width: 2.6;
		stroke-linecap: round;
		stroke-linejoin: round;
	}
	.status b {
		width: 7px;
		height: 7px;
		border-radius: 50%;
		background: currentColor;
		animation: blink 1s ease-in-out infinite;
	}
	.status[data-phase='uploading'],
	.status[data-phase='splitting'] {
		color: var(--text);
	}
	.status[data-phase='done'] {
		color: var(--audio);
		border-color: rgba(201, 242, 77, 0.35);
		background: var(--audio-dim);
	}
	.status[data-phase='error'] {
		color: var(--danger);
		border-color: rgba(255, 128, 128, 0.4);
	}

	.close {
		display: grid;
		place-items: center;
		flex-shrink: 0;
		width: 32px;
		height: 32px;
		border: 0;
		border-radius: 10px;
		background: transparent;
		color: var(--faint);
		transition:
			background 0.15s,
			color 0.15s;
	}
	.close:hover {
		background: var(--panel-2);
		color: var(--text);
	}
	.close svg {
		width: 16px;
		height: 16px;
		fill: none;
		stroke: currentColor;
		stroke-width: 2.2;
		stroke-linecap: round;
	}

	/* ---- the forking progress bar ---- */
	.meter {
		display: grid;
		gap: 0;
		margin-top: 20px;
		transition: gap 0.5s var(--ease);
	}
	.meter.split {
		gap: 10px;
	}
	.meter .lane {
		display: block;
		height: 3px;
		background: var(--line);
		overflow: hidden;
		transition: border-radius 0.5s;
	}
	.meter.split .lane {
		border-radius: 3px;
	}
	.meter .lane i {
		display: block;
		height: 100%;
		transition: width 0.25s linear;
	}
	.meter .lane.v i {
		background: var(--video);
	}
	.meter .lane.a i {
		background: var(--audio);
	}
	.meter.split .lane i {
		width: 100% !important;
		background-image: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.85), transparent);
		background-size: 35% 100%;
		background-repeat: no-repeat;
		animation: sweep 1.15s linear infinite;
	}
	.meter.split .lane.a i {
		animation-delay: 0.3s;
	}

	.error {
		margin-top: 16px;
		padding: 12px 14px;
		border-radius: 12px;
		background: rgba(255, 128, 128, 0.09);
		border: 1px solid rgba(255, 128, 128, 0.28);
		color: #ffc2c2;
		font-size: 14px;
		overflow-wrap: anywhere;
	}

	/* ---- the two results ---- */
	.tracks {
		display: grid;
		grid-template-columns: minmax(0, 1.08fr) minmax(0, 1fr);
		gap: 14px;
		margin-top: 20px;
		align-items: start;
	}
	.tracks.solo {
		grid-template-columns: minmax(0, 1fr);
	}
	.sound {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 14px;
	}

	.track {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 14px;
		padding: 16px;
		border-radius: 16px;
		border: 1px solid;
		min-width: 0;
	}
	.track.v {
		--tint: var(--video);
		background: var(--video-dim);
		border-color: rgba(157, 140, 255, 0.28);
	}
	.track.a {
		--tint: var(--audio);
		background: var(--audio-dim);
		border-color: rgba(201, 242, 77, 0.24);
	}

	.tag {
		display: flex;
		align-items: center;
		gap: 9px;
		font-size: 13px;
		font-weight: 650;
		letter-spacing: 0.09em;
		text-transform: uppercase;
		color: var(--tint);
	}
	.tag b {
		width: 8px;
		height: 8px;
		border-radius: 2px;
		background: var(--tint);
	}
	.tag em {
		font-style: normal;
		font-weight: 500;
		letter-spacing: 0.04em;
		color: var(--muted);
		text-transform: none;
	}

	video,
	.nopreview {
		display: block;
		width: 100%;
		aspect-ratio: 16 / 9;
		max-height: 340px;
		border-radius: 12px;
		background: #000;
	}
	.nopreview {
		display: grid;
		place-items: center;
		padding: 20px;
		text-align: center;
		font-size: 14px;
		color: var(--muted);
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
	.name {
		font-size: 13px;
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
	.facts span + span::before {
		content: '·';
		margin: 0 7px;
		color: var(--faint);
	}

	.download {
		display: inline-flex;
		align-items: center;
		gap: 7px;
		flex-shrink: 0;
		padding: 9px 14px 9px 11px;
		border-radius: 11px;
		background: var(--tint);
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
		filter: brightness(1.1);
	}
	.download:active {
		transform: translateY(0);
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

	/* ---- both tracks in one zip: the two colours meet again ---- */
	.bundle {
		display: flex;
		align-items: center;
		gap: 12px 16px;
		margin-top: 14px;
		padding: 14px 16px;
		border-radius: 16px;
		border: 1px solid transparent;
		background:
			linear-gradient(var(--panel-2), var(--panel-2)) padding-box,
			linear-gradient(100deg, rgba(157, 140, 255, 0.6), rgba(201, 242, 77, 0.5)) border-box;
	}
	.bundle p {
		flex: 1;
		min-width: 0;
	}
	.bundle strong {
		display: block;
		font-size: 15px;
		font-weight: 600;
	}
	.bundle span {
		display: block;
		margin-top: 2px;
		font-size: 11.5px;
		color: var(--muted);
	}
	.bundle i {
		font-style: normal;
		margin: 0 7px;
		color: var(--faint);
	}
	.zip {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		flex-shrink: 0;
		padding: 10px 16px 10px 12px;
		border-radius: 11px;
		background: linear-gradient(100deg, var(--video), var(--audio));
		color: #0d0d12;
		font-size: 14px;
		font-weight: 650;
		text-decoration: none;
		transition:
			transform 0.2s var(--ease),
			filter 0.2s,
			box-shadow 0.2s;
	}
	.zip:hover {
		transform: translateY(-1px);
		filter: brightness(1.08);
		box-shadow: 0 10px 30px -12px rgba(157, 140, 255, 0.8);
	}
	.zip:active {
		transform: translateY(0);
	}
	.zip svg {
		width: 18px;
		height: 18px;
		fill: none;
		stroke: currentColor;
		stroke-width: 2;
		stroke-linecap: round;
		stroke-linejoin: round;
	}

	.note {
		margin-top: 14px;
		font-size: 13.5px;
		color: var(--muted);
	}

	@keyframes sweep {
		from {
			background-position: -60% 0;
		}
		to {
			background-position: 160% 0;
		}
	}
	@keyframes blink {
		50% {
			opacity: 0.25;
		}
	}

	@media (max-width: 760px) {
		.card {
			padding: 16px;
		}
		.tracks {
			grid-template-columns: minmax(0, 1fr);
		}
	}
	@media (max-width: 460px) {
		.file,
		.bundle {
			flex-direction: column;
			align-items: stretch;
		}
		.download,
		.zip {
			justify-content: center;
		}
	}
</style>
