# askwell team server. Build from the repo root:
#   docker build -f packages/server/Dockerfile -t askwell-server .
FROM node:24-slim AS build
RUN npm install -g pnpm@12
WORKDIR /repo
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json ./
COPY packages/askwell/package.json packages/askwell/
COPY packages/server/package.json packages/server/
RUN pnpm install --frozen-lockfile --filter @askwell/server...
COPY packages/askwell packages/askwell
COPY packages/server packages/server
# askwell's build also copies the dashboard UI when it exists; the server doesn't need it.
RUN pnpm --filter askwell build && pnpm --filter @askwell/server build \
 && pnpm --filter @askwell/server deploy --prod /out

FROM node:24-slim
# Inside the container the server must listen on all interfaces for the port mapping to reach it;
# docker-compose.yml publishes that port on 127.0.0.1 only, behind the TLS proxy.
ENV NODE_ENV=production PORT=8080 HOST=0.0.0.0
WORKDIR /app
COPY --from=build --chown=node:node /out ./
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "dist/main.js"]
