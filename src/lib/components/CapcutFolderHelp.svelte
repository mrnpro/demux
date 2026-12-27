<script lang="ts">
	import {
		MAC_PROJECTS,
		WINDOWS_COMMAND,
		WINDOWS_HELPER,
		WINDOWS_HELPER_NAME
	} from '../capcut-help.ts';

	/** Shows how to open CapCut's projects folder, with a line to copy for Mac or Windows. */
	const uid = $props.id();
	const SYSTEMS = [
		{ id: 'mac', label: 'Mac' },
		{ id: 'windows', label: 'Windows' }
	] as const;

	// Start on the system this page is being viewed on.
	let os = $state<'mac' | 'windows'>(
		typeof navigator !== 'undefined' && /Windows/i.test(navigator.userAgent) ? 'windows' : 'mac'
	);
	let copied = $state(false);

	const line = $derived(os === 'windows' ? WINDOWS_COMMAND : MAC_PROJECTS);
	const helper = `data:application/octet-stream;charset=utf-8,${encodeURIComponent(WINDOWS_HELPER)}`;

	async function copy() {
		try {
			await navigator.clipboard.writeText(line);
		} catch {
			// Browsers only allow that on localhost or https. Opened from another
			// device over the network, fall back to the older way.
			const area = document.createElement('textarea');
			area.value = line;
			area.style.position = 'fixed';
			area.style.opacity = '0';
			document.body.append(area);
			area.select();
			document.execCommand('copy');
			area.remove();
		}
		copied = true;
		setTimeout(() => (copied = false), 1600);
	}
</script>

<div class="help">
	<div class="segments" role="radiogroup" aria-label="The computer CapCut is on">
		{#each SYSTEMS as system (system.id)}
			<label class:on={os === system.id}>
				<input class="sr-only" type="radio" name="{uid}-os" value={system.id} bind:group={os} />
				{system.label}
			</label>
		{/each}
	</div>

	<p>
		{#if os === 'windows'}
			Paste this into Command Prompt, PowerShell or the Run box (Windows key + R):
		{:else}
			In Finder choose Go &gt; Go to Folder, then paste:
		{/if}
	</p>

	<div class="line">
		<code>{line}</code>
		<button type="button" onclick={copy}>{copied ? 'Copied' : 'Copy'}</button>
	</div>

	{#if os === 'windows'}
		<p class="more">
			Or <a href={helper} download={WINDOWS_HELPER_NAME}>download a file that opens it with a double-click</a>.
			The same file is inside every project's zip. If a different folder opens, CapCut keeps its
			projects somewhere else: "Save to" in CapCut's settings shows where.
		</p>
	{/if}
</div>

<style>
	.help {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		justify-items: start;
		gap: 10px;
		margin-top: 8px;
		padding: 12px;
		border-radius: 12px;
		border: 1px solid var(--line);
		background: rgba(0, 0, 0, 0.28);
	}

	.segments {
		display: inline-flex;
		padding: 3px;
		border-radius: 11px;
		background: rgba(255, 255, 255, 0.05);
		border: 1px solid var(--line);
	}
	.segments label {
		padding: 4px 12px;
		border-radius: 8px;
		font-size: 13px;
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
		background: var(--text);
		color: #0c0c10;
	}
	.segments label:focus-within {
		outline: 2px solid var(--text);
		outline-offset: 2px;
	}

	p {
		font-size: 13.5px;
		color: var(--muted);
	}
	.more a {
		color: var(--text);
		text-underline-offset: 3px;
	}

	.line {
		display: flex;
		align-items: stretch;
		gap: 8px;
		justify-self: stretch;
		min-width: 0;
	}
	code {
		flex: 1;
		min-width: 0;
		padding: 9px 12px;
		border-radius: 9px;
		background: rgba(255, 255, 255, 0.06);
		font-size: 12.5px;
		white-space: nowrap;
		overflow-x: auto;
		scrollbar-width: none;
		user-select: all;
	}
	button {
		flex-shrink: 0;
		min-width: 74px;
		padding: 0 14px;
		border-radius: 9px;
		border: 1px solid var(--line-2);
		background: transparent;
		font-size: 13px;
		font-weight: 600;
		transition:
			background 0.2s,
			border-color 0.2s;
	}
	button:hover {
		background: var(--panel-2);
		border-color: #55556a;
	}
</style>
