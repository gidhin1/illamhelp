FROM node:24-trixie-slim AS base

FROM base AS build
WORKDIR /workspace

ARG NEXT_PUBLIC_API_BASE_URL=http://localhost:4000/api
ARG NEXT_PUBLIC_MEDIA_GRPC_WEB_URL=http://localhost:9091
ARG NEXT_PUBLIC_WEB_APP_URL=http://localhost:3000
ENV NEXT_PUBLIC_API_BASE_URL=$NEXT_PUBLIC_API_BASE_URL
ENV NEXT_PUBLIC_MEDIA_GRPC_WEB_URL=$NEXT_PUBLIC_MEDIA_GRPC_WEB_URL
ENV NEXT_PUBLIC_WEB_APP_URL=$NEXT_PUBLIC_WEB_APP_URL

RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages packages
COPY patches patches
COPY admin/package.json admin/package.json
RUN pnpm install --frozen-lockfile

COPY admin admin
RUN pnpm --filter @illamhelp/admin build

FROM base
WORKDIR /app/admin
ENV NODE_ENV=production
ENV HOSTNAME=0.0.0.0
ENV PORT=3003
RUN groupadd --gid 10001 nodejs && \
    useradd --uid 10001 --gid nodejs --no-create-home --shell /usr/sbin/nologin nextjs
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx
COPY --from=build /workspace/admin/.next/standalone /app
COPY --from=build /workspace/admin/.next/static /app/admin/.next/static
RUN mkdir -p /app/admin/public
USER 10001:10001
EXPOSE 3003
CMD ["node", "server.js"]
