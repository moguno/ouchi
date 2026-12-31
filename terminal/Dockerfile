FROM alpine:3.22

# Dedicated sandbox for ouchi's built-in terminal. This is
# deliberately not the pochi image: no Node.js, no pochi
# code and no monitoring tools — just a shell and the
# OpenSSH client (ssh / ssh-keygen / ssh-copy-id). BusyBox
# provides vi and the usual small utilities.
RUN apk add --no-cache \
      bash \
      ca-certificates \
      ncurses-terminfo-base \
      openssh-client

# The portal injects keys under /home/node/.ssh as uid/gid
# 1000, so keep that identity stable.
RUN addgroup -g 1000 node \
 && adduser -D -u 1000 -G node -h /home/node -s /bin/bash node \
 && mkdir -p /home/node/.ssh \
 && chown -R node:node /home/node \
 && chmod 700 /home/node/.ssh

# Login-shell startup message for the global terminal. The
# device terminal execs ssh directly without a login shell,
# so it never shows there.
COPY profile.d/ouchi-terminal.sh /etc/profile.d/ouchi-terminal.sh

ENV HOME=/home/node \
    TERM=xterm-256color

WORKDIR /home/node
USER node

CMD ["bash", "-l"]
