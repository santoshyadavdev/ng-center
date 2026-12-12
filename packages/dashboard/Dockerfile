# askright team dashboard: the static Angular build behind nginx. Build from the repo root:
#   docker build -f packages/dashboard/Dockerfile -t askright-dashboard .
# Run with ASKRIGHT_API_BASE set to the team server's public URL, e.g. https://askright-api.example.com
FROM node:24-slim AS build
RUN npm install -g pnpm@12
WORKDIR /repo
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json ./
COPY packages/dashboard/package.json packages/dashboard/
RUN pnpm install --frozen-lockfile --filter ./packages/dashboard
COPY packages/dashboard packages/dashboard
RUN pnpm --filter ./packages/dashboard build

FROM nginxinc/nginx-unprivileged:1.29-alpine
COPY packages/dashboard/docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY packages/dashboard/docker/40-askright-config.sh /docker-entrypoint.d/40-askright-config.sh
COPY --from=build /repo/packages/dashboard/dist/dashboard/browser /usr/share/nginx/html
EXPOSE 8080
