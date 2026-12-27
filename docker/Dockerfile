ARG NODE_VERSION=26
FROM node:${NODE_VERSION}-trixie-slim

# git is used by create-nuxt and for dependencies hosted on git, and openssl by
# some packages with native binaries, such as Prisma
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates git openssl \
    && rm -rf /var/lib/apt/lists/*

# Yarn is only included in the node image before version 26
RUN npm install -g --allow-scripts=pnpm,bun,yarn pnpm bun $(command -v yarn > /dev/null || echo yarn) \
    && npm cache clean --force

# Everything above is the same for every user, so keep the ids below it to let
# Docker reuse those layers
ARG DOCKER_USER_UID=1000
ARG DOCKER_USER_GID=1000

# Give the node user the same ids as the user on the host, so that files created in
# the container belong to them. The ids can already be in use in the image, for
# example on macOS or when running as root, so allow duplicates with -o
RUN groupmod -o -g "$DOCKER_USER_GID" node \
    && usermod -o -u "$DOCKER_USER_UID" -g "$DOCKER_USER_GID" node \
    && mkdir -p /home/node/src \
    && chown -R "$DOCKER_USER_UID:$DOCKER_USER_GID" /home/node

# With duplicate ids, the home directory would be that of the first matching user
ENV HOME=/home/node
ENV NPM_CONFIG_UPDATE_NOTIFIER=false

WORKDIR /home/node/src
