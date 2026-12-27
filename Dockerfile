# syntax=docker/dockerfile:1

# ---- Build: compile the SvelteKit app ---------------------------------------
# The result is plain JavaScript, identical for every kind of processor, so
# this stage always runs natively on the machine doing the build.
FROM --platform=$BUILDPLATFORM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build

# ---- Run: Node and ffmpeg, nothing else --------------------------------------
FROM node:24-alpine
RUN apk add --no-cache ffmpeg \
	&& mkdir -p /data && chown node:node /data
WORKDIR /app
# build/ contains the whole app; package.json only marks it as an ES module.
COPY --from=build /app/build ./build
COPY --from=build /app/package.json ./

# Listen on every address inside the container (Docker decides who can reach
# it), accept uploads of any size, and keep results in /data.
ENV NODE_ENV=production \
	HOST=0.0.0.0 \
	PORT=5273 \
	BODY_SIZE_LIMIT=Infinity \
	ASSET_DIR=/data \
	DEMUX_IN_DOCKER=1

# Split tracks, tightened videos and CapCut projects are saved here. Mount a
# volume or a folder on it to keep them when the container is removed.
VOLUME /data
EXPOSE 5273
USER node
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
	CMD wget -q -O /dev/null http://127.0.0.1:5273/ || exit 1
CMD ["node", "build"]
