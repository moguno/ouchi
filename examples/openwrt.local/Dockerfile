FROM node:22-bookworm-slim

# ルーターへの SSH（ssh）と鍵生成（ssh-keygen）に openssh-client を使う。
# それ以外の依存は入れない（npm 依存ゼロ）。
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssh-client \
  && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production \
    OUCHI_URL=http://ouchi-portal:3000 \
    OPENWRT_DATA_DIR=/data

WORKDIR /app
COPY package.json ./
COPY src ./src

# 鍵ペア・設定・known_hosts の置き場。名前付きボリュームは
# 初回マウント時にこの所有権を引き継ぐ。
RUN mkdir -p /data && chown node:node /data

USER node

EXPOSE 8093
CMD ["node", "src/main.js"]
