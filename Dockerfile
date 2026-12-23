# ableton-mind MCP server — Docker image
#
# Primary use case: run the TypeScript MCP server in a container that connects
# to the Python bridge running on the host (Ableton Live must be local).
#
# The image does not include Ableton Live or the Remote Script; those stay on
# the host. The container only runs Node 20 + dist/.
#
# Build:    docker build -t ableton-mind .
# Run:      docker run --rm -i --network host \
#             -e ABLETON_MIND_HOST=127.0.0.1 \
#             -e ABLETON_MIND_PORT=9876 \
#             ableton-mind

FROM node:20-alpine AS builder
WORKDIR /app

# Copy manifests first for dependency cache.
COPY package.json package-lock.json* tsup.config.ts tsconfig.json ./
# `npm ci` installs exactly the audited lockfile tree (deterministic).
# --ignore-scripts skips the `prepare` lifecycle (scripts/ is copied below and
# `npm run build` runs explicitly on line 29).
RUN npm ci --no-audit --no-fund --ignore-scripts

# Copy source + recipes + knowledge + scripts (build:postbuild copies assets).
COPY src ./src
COPY recipes ./recipes
COPY scripts ./scripts

RUN npm run build

# ----- runtime image --------------------------------------------------------
FROM node:20-alpine
WORKDIR /app

# Build dependencies are not needed at runtime.
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/recipes ./recipes
COPY --from=builder /app/src/knowledge ./knowledge
COPY package.json package-lock.json* README.md LICENSE ./

# Production deps only, from the exact lockfile (deterministic, matches audit).
# --ignore-scripts: dist/ is already copied from the builder; prepare is a
# dev-time hook and scripts/ is not in the runtime image.
RUN npm ci --omit=dev --no-audit --no-fund --ignore-scripts

ENV NODE_ENV=production \
    ABLETON_MIND_HOST=127.0.0.1 \
    ABLETON_MIND_PORT=9876 \
    ABLETON_MIND_LOG_LEVEL=info

# Drop root: the node:alpine image ships an unprivileged `node` user.
RUN chown -R node:node /app
USER node

# stdio MCP transport — usa stdin/stdout.
CMD ["node", "dist/index.js"]
