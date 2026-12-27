import { ffmpegReady } from '#lib/server/split.ts';
import { isThisComputer } from '#lib/server/upload.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ getClientAddress }) => {
	return {
		ffmpegReady: await ffmpegReady(),
		// False when the page is opened from another device on the network.
		onThisComputer: isThisComputer(getClientAddress()),
		// Set by the Dockerfile. In a container there is no assets folder to point at
		// and no way to tell a local visitor from one on the network.
		inDocker: process.env.DEMUX_IN_DOCKER === '1'
	};
};
