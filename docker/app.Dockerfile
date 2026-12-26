# API and web app.
FROM oven/bun:1.5.0-slim AS build
WORKDIR /app
COPY package.json bun.lock bunfig.toml tsconfig.base.json LICENSE ./
COPY packages/schema/package.json packages/schema/
COPY packages/score/package.json packages/score/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY e2e/package.json e2e/
RUN bun install --frozen-lockfile
COPY packages packages
COPY apps/api apps/api
COPY apps/web apps/web
COPY docker/compose.images.yaml docker/
RUN bun run build && rm -rf node_modules apps/*/node_modules packages/*/node_modules && bun install --frozen-lockfile --production

FROM oven/bun:1.5.0-slim
LABEL org.opencontainers.image.source=https://github.com/jondmarien/Plucksight \
      org.opencontainers.image.description="Plucksight, the web app and its server" \
      org.opencontainers.image.licenses=PolyForm-Noncommercial-1.0.0
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 DATA_DIR=/data WEB_DIST=/app/apps/web/dist PORT=8787
COPY --from=build --chown=bun:bun /app /app
# So that people can type `docker compose exec app plucksight invite`.
RUN mkdir /data && chown bun:bun /data \
 && printf '#!/bin/sh\nexec bun /app/apps/api/src/cli.ts "$@"\n' > /usr/local/bin/plucksight \
 && chmod 755 /usr/local/bin/plucksight
USER bun
VOLUME /data
EXPOSE 8787
HEALTHCHECK --interval=15s --timeout=3s --start-period=10s CMD ["bun", "-e", "process.exit((await fetch('http://127.0.0.1:' + process.env.PORT + '/healthz')).ok ? 0 : 1)"]
CMD ["bun", "apps/api/src/main.ts"]
