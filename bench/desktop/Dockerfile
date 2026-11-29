ARG HOPPER_DESKTOP_BASE=apps
FROM node:22-bookworm-slim AS dependencies
WORKDIR /opt/hopper
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

FROM ubuntu:24.04 AS desktop-base
ARG DEBIAN_FRONTEND=noninteractive
RUN --mount=type=tmpfs,target=/var/cache/apt/archives \
    apt-get update && cd /tmp && apt-get download libeatmydata1 \
    && dpkg-deb -x libeatmydata1*.deb /opt/eatmydata \
    && export LD_PRELOAD=/opt/eatmydata/usr/lib/x86_64-linux-gnu/libeatmydata.so.1 \
    && apt-get install -y --no-install-recommends -o Dpkg::Options::=--force-unsafe-io \
       ca-certificates curl dbus-x11 at-spi2-core gir1.2-atspi-2.0 gir1.2-gtk-3.0 \
       python3-gi python3-pyte xvfb openbox xterm xdotool x11-utils xauth imagemagick \
       fonts-dejavu fonts-liberation tini procps \
    && rm -rf /tmp/libeatmydata1*.deb /var/lib/apt/lists/*
COPY --from=dependencies /usr/local/bin/node /usr/local/bin/node
COPY --from=dependencies /opt/hopper/node_modules /opt/hopper/node_modules
RUN useradd --create-home hopper && install -d -o hopper -g hopper -m 0700 /run/desktop

FROM desktop-base AS apps
RUN --mount=type=tmpfs,target=/var/cache/apt/archives \
    export LD_PRELOAD=/opt/eatmydata/usr/lib/x86_64-linux-gnu/libeatmydata.so.1 \
    && curl --fail --location --retry 3 --output /tmp/chrome.deb \
       https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb \
    && curl --fail --location --retry 3 --output /tmp/code.deb \
       https://update.code.visualstudio.com/latest/linux-deb-x64/stable \
    && curl --fail --location --retry 3 --output /tmp/thunderbird.tar.xz \
       'https://download.mozilla.org/?product=thunderbird-latest-ssl&os=linux64&lang=en-US' \
    && apt-get update \
    && apt-get install -y --no-install-recommends -o Dpkg::Options::=--force-unsafe-io \
       /tmp/chrome.deb /tmp/code.deb python3-uno libreoffice-gtk3 libreoffice-writer \
       libreoffice-calc libreoffice-impress gimp vlc thunar libdbus-glib-1-2 xz-utils \
    && tar -xf /tmp/thunderbird.tar.xz -C /opt \
    && ln -s /opt/thunderbird/thunderbird /usr/local/bin/thunderbird \
    && rm -rf /opt/eatmydata /tmp/chrome.deb /tmp/code.deb /tmp/thunderbird.tar.xz /var/lib/apt/lists/*

FROM ${HOPPER_DESKTOP_BASE} AS desktop
RUN install -d -m 1777 /tmp/.X11-unix
WORKDIR /opt/hopper
COPY src src
COPY extension extension
COPY server server
COPY bench/desktop bench/desktop
ENV DISPLAY=:99 NO_AT_BRIDGE=0 GTK_MODULES=gail:atk-bridge QT_ACCESSIBILITY=1 SAL_USE_VCLPLUGIN=gtk3
USER hopper
ENTRYPOINT ["/usr/bin/tini", "--", "dbus-run-session", "--", "/opt/hopper/bench/desktop/session.sh"]
