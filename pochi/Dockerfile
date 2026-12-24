FROM node:22-bookworm-slim

# 到達性チェックに ping、SSH 方式のフォールバックに ssh / ssh-keygen を使う。
# それ以外の依存は入れない。
RUN apt-get update \
  && apt-get install -y --no-install-recommends iputils-ping openssh-client \
  && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production \
    OUCHI_URL=http://ouchi-portal:3000 \
    POCHI_DATA_DIR=/data

WORKDIR /app
COPY package.json ./
COPY src ./src

# SSH 鍵ペアの置き場。名前付きボリュームは初回マウント時にこの所有権を引き継ぐ。
RUN mkdir -p /data /run/ouchi && chown node:node /data /run/ouchi

USER node

CMD ["node", "src/main.js"]
