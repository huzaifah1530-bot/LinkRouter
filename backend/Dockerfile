# Build from the repository root:  docker build -f backend/Dockerfile -t linkrouter-api .
FROM node:22-alpine AS build
WORKDIR /repo
COPY package.json package-lock.json tsconfig.base.json ./
COPY shared/package.json shared/
COPY extension/package.json extension/
COPY backend/package.json backend/
RUN npm ci --workspace shared --workspace backend --include-workspace-root
COPY shared shared
COPY backend backend
RUN npm run build -w shared && npm run build -w backend

FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /repo
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY extension/package.json extension/
COPY backend/package.json backend/
RUN npm ci --omit=dev --workspace shared --workspace backend --include-workspace-root && npm cache clean --force
COPY --from=build /repo/shared/dist shared/dist
COPY --from=build /repo/backend/dist backend/dist
COPY backend/src/database/migrations backend/src/database/migrations
USER node
WORKDIR /repo/backend
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:8080/health || exit 1
CMD ["node", "dist/server.js"]
