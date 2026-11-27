FROM node:22-bookworm-slim AS runtime

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates libnss3-tools openssl python3-venv \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /opt/fc
ENV PLAYWRIGHT_BROWSERS_PATH=/opt/playwright
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npx playwright install --with-deps --only-shell chromium \
    && rm -rf /var/lib/apt/lists/*
ENV PATH="/opt/mitmproxy/bin:${PATH}"
RUN python3 -m venv /opt/mitmproxy && pip install --no-cache-dir mitmproxy==11.0.2

FROM runtime
COPY cli ./cli
COPY dashboard ./dashboard
COPY extension ./extension
COPY fixtures ./fixtures
COPY sdk ./sdk
COPY server ./server
COPY src ./src
COPY test/support/offline.mjs ./test/support/offline.mjs
COPY hosted/browser-server.mjs hosted/fixture-server.mjs hosted/fixture.html hosted/fixture-probes.js \
    hosted/browser-rpc.mjs hosted/network.mjs hosted/offline.mjs hosted/probe.mjs hosted/policy.py hosted/run-proxy.sh ./hosted/
USER 1000:1000
