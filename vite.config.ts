import adapter from '@sveltejs/adapter-node';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

export default defineConfig({
	plugins: [
		sveltekit({
			compilerOptions: {
				// Force runes mode for the project, except for libraries. Can be removed in svelte 6.
				runes: ({ filename }) =>
					filename.split(/[/\\]/).includes('node_modules') ? undefined : true
			},

			// A plain Node server: this app shells out to ffmpeg and writes files to disk.
			adapter: adapter()
		})
	],
	server: {
		port: 5273,
		strictPort: true,
		// With `npm run dev:lan`, other devices may also use this computer's .local name.
		allowedHosts: ['.local'],
		// Saved tracks land in assets/; they are output, not source, so don't watch them.
		watch: { ignored: ['**/assets/video/**', '**/assets/audio/**', '**/assets/trimmed/**', '**/assets/capcut/**'] }
	}
});
