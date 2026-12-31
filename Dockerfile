FROM --platform=$BUILDPLATFORM node:22-alpine AS build

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build

FROM node:22-alpine AS runtime

ENV NODE_ENV=production \
    PORT=3000 \
    HOST=0.0.0.0 \
    OUCHI_DB_PATH=/app/data/ouchi.sqlite

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
# ssh-keygen / ssh-agent for ouchi-held keys.
RUN apk add --no-cache openssh-client

COPY --from=build /app/demo-dist ./demo-dist
COPY --from=build /app/server-dist ./server-dist
COPY --from=build /app/mcp-dist ./mcp-dist
COPY --from=build /app/contract-v1 ./contract-v1
COPY --from=build /app/LICENSE ./LICENSE
COPY --from=build /app/ICON_LICENSES.md ./ICON_LICENSES.md

RUN mkdir -p /app/data /app/keys /run/ouchi /run/ouchi-agent && chown -R node:node /app /run/ouchi /run/ouchi-agent

# Starts as root only for the entrypoint: it reads the Docker
# socket's group id, grants it to node, then drops to node
# (see docker-entrypoint.sh). The server never runs as root.
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN chmod +x /usr/local/bin/docker-entrypoint.sh
ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]

EXPOSE 3000 3333 3443
VOLUME ["/app/data", "/app/keys"]
CMD ["node", "server-dist/index.js"]
