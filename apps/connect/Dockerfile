# Build from the repository root so the workspace packages resolve:
#
#   docker build -f apps/connect/Dockerfile -t octant-connect .
#
# compose.yaml beside this file runs it with its proxy and share service.
FROM oven/bun:1.4.4 AS build
WORKDIR /src
COPY . .
# --ignore-scripts: the service is pure TypeScript, so the native modules other
# workspaces declare are never loaded and must not be compiled in this image.
RUN bun install --frozen-lockfile --ignore-scripts --filter '@octant/connect' \
  && bun build apps/connect/src/main.ts apps/connect/src/adminCli.ts apps/connect/src/notifications/main.ts --target=bun --outdir=/out \
  && cp -R apps/connect/src/page /out/page \
  && cp node_modules/@fontsource-variable/geist/LICENSE /out/geist-LICENSE

# What runs holds three files of program, the pages, their typeface and nothing else of the
# repository. compose.notifications.yaml runs the third, in a container of its own.
FROM oven/bun:1.4.4
RUN mkdir /data && chown bun:bun /data \
  && printf '#!/bin/sh\nexec bun /app/adminCli.js "$@"\n' > /usr/local/bin/octant-connect \
  && chmod 755 /usr/local/bin/octant-connect
COPY --from=build /out /app
WORKDIR /app
USER bun
ENV OCTANT_CONNECT_HOST=0.0.0.0 \
    OCTANT_CONNECT_PORT=4110 \
    OCTANT_CONNECT_DATA_DIR=/data
EXPOSE 4110
VOLUME /data

CMD ["bun", "/app/main.js"]
