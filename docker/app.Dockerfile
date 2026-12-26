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
RUN bun run build && rm -rf node_modules apps/*/node_modules packages/*/node_modules && bun install --frozen-lockfile --production

FROM oven/bun:1.5.0-slim
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 DATA_DIR=/data WEB_DIST=/app/apps/web/dist PORT=8787
COPY --from=build --chown=bun:bun /app /app
RUN mkdir /data && chown bun:bun /data
USER bun
VOLUME /data
EXPOSE 8787
HEALTHCHECK --interval=15s --timeout=3s --start-period=10s CMD ["bun", "-e", "process.exit((await fetch('http://127.0.0.1:' + process.env.PORT + '/healthz')).ok ? 0 : 1)"]
CMD ["bun", "apps/api/src/main.ts"]
