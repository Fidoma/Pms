FROM oven/bun:1.4.5 AS build
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY . .
RUN DATABASE_URL=postgres://build:build@localhost:5432/build \
    HABEN_API_URL=http://localhost:3200/api/v1 \
    HABEN_API_TOKEN=hb_build_only \
    HABEN_WEB_URL=http://localhost:3200 \
    bun run build

FROM oven/bun:1.4.5
WORKDIR /app
COPY --from=build /app/package.json /app/bun.lock ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/.output ./.output
COPY --from=build /app/drizzle ./drizzle
COPY --from=build /app/src/server/migrate.ts ./src/server/migrate.ts
COPY --from=build /app/src/server/env.ts ./src/server/env.ts
EXPOSE 3300
CMD ["sh", "-c", "bun run db:migrate && bun run start"]
