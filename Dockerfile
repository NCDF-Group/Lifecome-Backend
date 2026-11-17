# syntax=docker/dockerfile:1

FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json* ./
RUN npm ci --omit=dev
# Both owned by node so the app and the migrator can read them whatever permissions the host
# checkout has: a file the server's git pull writes as owner-only would otherwise be unreadable.
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /app/drizzle ./drizzle
EXPOSE 3001
USER node
# Applies any pending migrations before every boot - safe to repeat (drizzle tracks what's
# already applied), and means a fresh deploy never needs a separate manual migration step.
CMD ["sh", "-c", "node dist/db/migrate.js && node dist/main.js"]
