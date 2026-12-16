# The multiplayer server as one self-contained image: server.ts and the protocol it shares with the viewer, bundled by
# Bun into one file, in Bun's Alpine image. No volumes, no state; settings from the environment (README.md's table).
# Built by .github/workflows/multiplayer.yml into ghcr.io/sidequestbar/voxelpest-multiplayer; by hand, from the
# repository's root (the server imports ../web/src/net/protocol.ts):
#
#   docker build -f multiplayer/Dockerfile -t voxelpest-multiplayer .
#   docker run --rm -p 8787:8787 -e ALLOWED_ORIGINS=https://map.side-quest.bar voxelpest-multiplayer
ARG BUN_VERSION=1.4

# the bundle is plain JavaScript, so it is made once on the builder's own platform for every target platform
FROM --platform=$BUILDPLATFORM oven/bun:${BUN_VERSION}-alpine AS build
WORKDIR /src
COPY web/src/net/protocol.ts web/src/net/protocol.ts
COPY multiplayer/server.ts multiplayer/server.ts
RUN bun build multiplayer/server.ts --target=bun --minify-syntax --outfile=/out/server.js

FROM oven/bun:${BUN_VERSION}-alpine
ARG VERSION=dev
LABEL org.opencontainers.image.title="voxelpest-multiplayer" \
      org.opencontainers.image.description="Budapest in voxels: the relay that lets the viewer's visitors see each other" \
      org.opencontainers.image.source="https://github.com/SideQuestBar/voxelpest" \
      org.opencontainers.image.version="$VERSION"
WORKDIR /app
COPY --from=build /out/server.js /app/server.js
ENV NODE_ENV=production PORT=8787 HOST=0.0.0.0
USER bun
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
    CMD ["bun", "-e", "const r = await fetch('http://127.0.0.1:' + (process.env.PORT || 8787) + '/status').catch(() => null); process.exit(r?.ok ? 0 : 1)"]
# Bun is PID 1 here; server.ts stops on SIGTERM itself
STOPSIGNAL SIGTERM
CMD ["bun", "server.js"]
