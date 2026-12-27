<script lang="ts">
	/** The drop-zone picture: one clip forking into a picture lane and a sound lane. */
	let { active = false }: { active?: boolean } = $props();

	const frames = Array.from({ length: 5 }, (_, i) => 312 + i * 36);
	const bars = Array.from({ length: 30 }, (_, i) => ({
		x: 312 + i * 6,
		h: 6 + Math.abs(Math.sin(i * 1.7) * Math.cos(i * 0.55)) * 24,
		delay: (i % 7) * 0.13
	}));
	const mini = Array.from({ length: 16 }, (_, i) => ({
		x: 38 + i * 7.4,
		h: 3 + Math.abs(Math.sin(i * 2.1)) * 9
	}));
</script>

<svg class="art" class:active viewBox="0 0 520 140" aria-hidden="true">
	<!-- the source clip: picture and sound still together -->
	<g class="source">
		<rect x="24" y="40" width="140" height="60" rx="12" />
		{#each [0, 1, 2] as i (i)}
			<rect class="frame" x={38 + i * 40} y="50" width="32" height="20" rx="4" />
		{/each}
		{#each mini as bar (bar.x)}
			<rect class="tick" x={bar.x} y={87 - bar.h / 2} width="3.4" height={bar.h} rx="1.7" />
		{/each}
	</g>

	<!-- the fork -->
	<path class="flow v" d="M164 62 C 226 62, 232 36, 296 36" />
	<path class="flow a" d="M164 78 C 226 78, 232 104, 296 104" />

	<!-- picture lane -->
	<g class="lane v">
		<rect class="bed" x="300" y="12" width="200" height="48" rx="12" />
		{#each frames as x (x)}
			<rect class="frame" {x} y="22" width="28" height="28" rx="5" />
		{/each}
	</g>

	<!-- sound lane -->
	<g class="lane a">
		<rect class="bed" x="300" y="80" width="200" height="48" rx="12" />
		{#each bars as bar (bar.x)}
			<rect
				class="bar"
				x={bar.x}
				y={104 - bar.h / 2}
				width="3"
				height={bar.h}
				rx="1.5"
				style:animation-delay="{bar.delay}s"
			/>
		{/each}
	</g>
</svg>

<style>
	.art {
		width: min(100%, 520px);
		height: auto;
		overflow: visible;
	}

	.source > rect:first-child {
		fill: var(--panel-2);
		stroke: var(--line-2);
		stroke-width: 1.5;
	}
	.source .frame {
		fill: var(--video);
		opacity: 0.55;
	}
	.source .tick {
		fill: var(--audio);
		opacity: 0.6;
	}

	.flow {
		fill: none;
		stroke-width: 2;
		stroke-linecap: round;
		stroke-dasharray: 3 9;
		animation: flow 1.4s linear infinite;
	}
	.flow.v {
		stroke: var(--video);
	}
	.flow.a {
		stroke: var(--audio);
	}

	.lane {
		transition: transform 0.5s var(--ease);
	}
	.bed {
		stroke-width: 1.5;
		transition: fill 0.3s;
	}
	.lane.v .bed {
		fill: var(--video-dim);
		stroke: rgba(157, 140, 255, 0.45);
	}
	.lane.a .bed {
		fill: var(--audio-dim);
		stroke: rgba(201, 242, 77, 0.4);
	}
	.lane.v .frame {
		fill: var(--video);
	}
	.bar {
		fill: var(--audio);
		transform-box: fill-box;
		transform-origin: center;
		animation: pulse 1.5s ease-in-out infinite;
	}

	/* While a file hovers over the page the lanes pull apart. */
	.active .lane.v {
		transform: translateY(-7px);
	}
	.active .lane.a {
		transform: translateY(7px);
	}
	.active .lane.v .bed {
		fill: rgba(157, 140, 255, 0.24);
	}
	.active .lane.a .bed {
		fill: rgba(201, 242, 77, 0.2);
	}
	.active .flow {
		animation-duration: 0.5s;
	}

	@keyframes flow {
		to {
			stroke-dashoffset: -24;
		}
	}
	@keyframes pulse {
		0%,
		100% {
			transform: scaleY(0.45);
		}
		50% {
			transform: scaleY(1);
		}
	}
</style>
