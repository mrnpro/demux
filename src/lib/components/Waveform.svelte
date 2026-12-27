<script lang="ts">
	import { formatTime } from '../format.ts';

	type Props = {
		src: string;
		/** Loudness bars, each 0..1 */
		peaks: number[];
		/** Used until the browser has read the real length */
		fallbackDuration?: number | null;
	};
	let { src, peaks, fallbackDuration = null }: Props = $props();

	let currentTime = $state(0);
	let mediaDuration = $state(0);
	let paused = $state(true);
	let failed = $state(false);
	let wave = $state<HTMLDivElement>();
	let scrubbing = false;

	const bars = $derived(peaks.length ? peaks : Array.from({ length: 80 }, () => 0.06));
	const duration = $derived(
		Number.isFinite(mediaDuration) && mediaDuration > 0 ? mediaDuration : (fallbackDuration ?? 0)
	);
	const progress = $derived(duration ? Math.min(1, currentTime / duration) : 0);

	function seekTo(e: PointerEvent) {
		if (!wave || !duration) return;
		const box = wave.getBoundingClientRect();
		const fraction = Math.min(1, Math.max(0, (e.clientX - box.left) / box.width));
		currentTime = fraction * duration;
	}

	function onpointerdown(e: PointerEvent) {
		if (failed) return;
		scrubbing = true;
		wave?.setPointerCapture(e.pointerId);
		seekTo(e);
	}

	function onkeydown(e: KeyboardEvent) {
		if (failed || !duration) return;
		const step = e.shiftKey ? 15 : 5;
		if (e.key === 'ArrowRight') currentTime = Math.min(duration, currentTime + step);
		else if (e.key === 'ArrowLeft') currentTime = Math.max(0, currentTime - step);
		else if (e.key === 'Home') currentTime = 0;
		else if (e.key === 'End') currentTime = duration;
		else if (e.key === ' ' || e.key === 'Enter') paused = !paused;
		else return;
		e.preventDefault();
	}
</script>

<div class="player" class:failed>
	<audio
		{src}
		preload="metadata"
		bind:currentTime
		bind:duration={mediaDuration}
		bind:paused
		onerror={() => (failed = true)}
	></audio>

	<button
		class="play"
		type="button"
		disabled={failed}
		aria-label={paused ? 'Play sound' : 'Pause sound'}
		onclick={() => (paused = !paused)}
	>
		{#if paused}
			<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l11-6.5a1 1 0 0 0 0-1.72l-11-6.5A1 1 0 0 0 8 5.5Z" /></svg>
		{:else}
			<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="5" width="4.5" height="14" rx="1.2" /><rect x="13.5" y="5" width="4.5" height="14" rx="1.2" /></svg>
		{/if}
	</button>

	<div
		class="wave"
		bind:this={wave}
		role="slider"
		tabindex={failed ? -1 : 0}
		aria-label="Position in the sound"
		aria-valuemin={0}
		aria-valuemax={Math.round(duration)}
		aria-valuenow={Math.round(currentTime)}
		aria-valuetext="{formatTime(currentTime)} of {formatTime(duration)}"
		{onpointerdown}
		onpointermove={(e) => scrubbing && seekTo(e)}
		onpointerup={() => (scrubbing = false)}
		onpointercancel={() => (scrubbing = false)}
		{onkeydown}
	>
		<svg viewBox="0 0 {bars.length * 3} 100" preserveAspectRatio="none" aria-hidden="true">
			{#each bars as peak, i (i)}
				{@const h = Math.max(5, peak * 96)}
				<rect
					x={i * 3}
					y={50 - h / 2}
					width="1.8"
					height={h}
					class:played={(i + 0.5) / bars.length <= progress}
				/>
			{/each}
		</svg>
	</div>

	<span class="time mono">
		{#if failed}
			No preview
		{:else}
			{formatTime(currentTime)}<i>/</i>{formatTime(duration)}
		{/if}
	</span>
</div>

{#if failed}
	<p class="why">This browser can't play this format, but the saved file is fine.</p>
{/if}

<style>
	.player {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr);
		grid-template-areas: 'play wave' 'play time';
		column-gap: 14px;
		row-gap: 6px;
		align-items: center;
		padding: 16px;
		border-radius: 14px;
		background: rgba(0, 0, 0, 0.32);
		border: 1px solid var(--line);
	}

	.play {
		grid-area: play;
		display: grid;
		place-items: center;
		width: 48px;
		height: 48px;
		border: 0;
		border-radius: 50%;
		background: var(--audio);
		color: #10130a;
		transition:
			transform 0.2s var(--ease),
			box-shadow 0.2s;
	}
	.play:hover:not(:disabled) {
		transform: scale(1.06);
		box-shadow: 0 0 0 6px var(--audio-dim);
	}
	.play:active:not(:disabled) {
		transform: scale(0.96);
	}
	.play:disabled {
		background: var(--line-2);
		color: var(--faint);
		cursor: not-allowed;
	}
	.play svg {
		width: 20px;
		height: 20px;
		fill: currentColor;
	}

	.wave {
		grid-area: wave;
		height: 64px;
		cursor: pointer;
		touch-action: none;
		border-radius: 6px;
	}
	.wave svg {
		display: block;
		width: 100%;
		height: 100%;
	}
	.wave rect {
		fill: rgba(201, 242, 77, 0.26);
		transition: fill 0.12s;
	}
	.wave rect.played {
		fill: var(--audio);
	}
	.failed .wave {
		cursor: default;
		opacity: 0.5;
	}

	.time {
		grid-area: time;
		font-size: 12px;
		color: var(--muted);
		letter-spacing: 0.02em;
	}
	.time i {
		font-style: normal;
		color: var(--faint);
		margin: 0 6px;
	}

	.why {
		margin-top: 8px;
		font-size: 13px;
		color: var(--muted);
	}
</style>
