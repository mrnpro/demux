# Demux

A local SvelteKit app that takes a video and saves its picture and its sound as two separate files. It can also cut the pauses out of a video.

## What it does

**Split.** Drop a video and get:

- the picture with no sound, in `assets/video/`
- the sound on its own, in `assets/audio/` (one file per audio track)
- both together as one zip, if you want a single download

Tracks are copied with ffmpeg, not re-encoded, so the split is fast and lossless. Choosing MP3, WAV or M4A for the sound re-encodes the audio only.

**Cut the pauses (optional).** On any finished split, "Find pauses" shows the sound's loudness over time and marks the stretches that would be removed. Two settings decide what counts as a pause: how quiet it has to be (from "only silence" to "quiet mumbling too") and how long it has to last. "Cut and rebuild video" then removes those stretches from picture and sound together and saves a new video in `assets/trimmed/`. Nothing is cut unless you ask.

Pauses are found from loudness alone, so this works in any language. The flip side: an "um" said at normal speaking volume is not a pause and stays in.

**CapCut project (optional).** The same panel has a "CapCut project" button. Instead of a finished video, it saves a CapCut project in `assets/capcut/<name>/`: your original video on the timeline, already cut into one clip per kept stretch. Nothing is re-encoded and every cut stays editable in CapCut. The project carries its own copy of the video, so the zip download can be opened on another computer. To open one, move the project folder into CapCut's projects folder (`~/Movies/CapCut/User Data/Projects/com.lveditor.draft` on a Mac), directly beside your other projects. It shows up on CapCut's home screen within a few seconds. The zip unpacks to exactly that one folder.

To help whoever receives a project, each one carries a how-to note and, for Windows, `Open CapCut projects folder.cmd`, a double-click file that opens CapCut's projects folder. The page shows the same thing as a line to copy, for Mac or Windows. All of these come from `src/lib/capcut-help.ts`.

CapCut's project format is private. The files written here copy the structure of a project saved by CapCut 9.4.0, held in `src/lib/server/capcut-template.json`. A project made this way was opened in CapCut 9.4.0 on macOS on 25 November 2026, with its clips and video loading from inside the project folder. If a newer CapCut stops opening these projects, that template is the thing to refresh.

## Requirements

- Node 20 or newer
- ffmpeg (`brew install ffmpeg`)

## Run it

```sh
npm install
npm run dev
```

Then open http://localhost:5273.

To run the built version instead of the dev server:

```sh
npm run build
npm start
```

## Run it in Docker

No Node or ffmpeg needed on the computer, only Docker.

```sh
docker compose up -d
```

Then open http://localhost:5273. That builds the image from this folder and keeps results in a Docker volume called `demux-data`.

To hand the app to someone without the source, build an image and save it to a file. Build for their processor: `linux/amd64` for most Windows and Linux PCs and Intel Macs, `linux/arm64` for Apple-silicon Macs.

```sh
docker buildx build --platform linux/amd64 -t demux --load .
docker save demux | gzip > demux-amd64.tar.gz
```

They load and start it with:

```sh
docker load -i demux-amd64.tar.gz
docker run -d --name demux --restart unless-stopped -p 127.0.0.1:5273:5273 -v demux-data:/data demux
```

Inside Docker the "Open folder" button is hidden, because a container can't open a window on the computer it runs on. Results are downloaded from the page instead.

## Where things live

| Path | What it does |
| --- | --- |
| `src/routes/+page.svelte` | The page: drop zone, format picker, queue |
| `src/lib/components/JobCard.svelte` | One result: the two tracks, the zip, the pause panel |
| `src/lib/components/TightenPanel.svelte` | The "Cut the pauses" panel and its preview |
| `src/lib/silence.ts` | Finds pauses from loudness; shared by the page (preview) and the server (the real cut) |
| `src/lib/server/split.ts` | ffmpeg work for splitting: probe, copy tracks |
| `src/lib/server/tighten.ts` | ffmpeg work for cutting pauses and rebuilding the video |
| `src/routes/api/split/+server.ts` | Receives a file, returns the separated tracks |
| `src/routes/api/tighten/+server.ts` | Receives a file, streams progress, returns the tightened video |
| `src/lib/server/capcut.ts` | Builds the CapCut project and its zip |
| `src/routes/api/capcut/+server.ts` | Receives a file and saves a CapCut project; also serves its zip |
| `src/routes/api/zip/+server.ts` | Streams saved tracks as one zip |
| `src/routes/files/[kind]/[name]/+server.ts` | Streams saved files for preview and download |

## Settings

Set these environment variables if you need to:

- `ASSET_DIR` — where results are saved (default: `assets` in this folder)
- `FFMPEG_PATH`, `FFPROBE_PATH` — use a specific ffmpeg build
