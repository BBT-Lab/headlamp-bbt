# syntax=docker/dockerfile:1
# Final container image. Override it with --build-arg IMAGE_BASE=<image>. The
# default is on its own FROM line so that Dependabot can update it.
ARG IMAGE_BASE=default-image-base
FROM alpine:3.24.4@sha256:f59abe656b692d901e184be3445e084786602108599d2a51d229c0f5a48c71bf AS default-image-base
FROM ${IMAGE_BASE} AS image-base

FROM --platform=${BUILDPLATFORM} golang:1.26.11@sha256:4165ee6bf3b7811fd7b40373290405c83d0167dcb87ee5f29c427cdcef45ff8f AS backend-build
WORKDIR /headlamp

ARG TARGETOS
ARG TARGETARCH
ARG GOFLAGS
ENV GOPATH=/go \
    GOPROXY=https://proxy.golang.org \
    GOFLAGS=${GOFLAGS} \
    GO111MODULE=on\
    CGO_ENABLED=0\ 
    GOOS=${TARGETOS}\
    GOARCH=${TARGETARCH}

# Keep go mod download separated so source changes don't trigger install
COPY ./backend/go.* /headlamp/backend/
RUN --mount=type=cache,target=/go/pkg/mod \
    cd ./backend && go mod download

COPY ./backend /headlamp/backend

RUN --mount=type=cache,target=/root/.cache/go-build \
    --mount=type=cache,target=/go/pkg/mod \
    cd ./backend && GOFLAGS="-trimpath ${GOFLAGS}" go build -o ./headlamp-server ./cmd/

FROM --platform=${BUILDPLATFORM} node:22@sha256:7c400d78797d8cbe3f6bb21d2227b86af4cd24b0014cc9f62ff989cc16de988e AS frontend-build

# Keep npm install separated so source changes don't trigger install
COPY frontend/package*.json /headlamp/frontend/
WORKDIR /headlamp
RUN cd ./frontend && npm ci --only=prod

FROM frontend-build AS frontend
ARG HEADLAMP_SOURCE_COMMIT
ARG HEADLAMP_BUILD_MANIFEST
ENV HEADLAMP_SOURCE_COMMIT=${HEADLAMP_SOURCE_COMMIT} \
    HEADLAMP_BUILD_MANIFEST=${HEADLAMP_BUILD_MANIFEST}

COPY ./frontend /headlamp/frontend

WORKDIR /headlamp

# Expose app metadata and manifests only while generating the frontend build.
RUN --mount=type=bind,source=app,target=/headlamp/app,ro \
    cd ./frontend && npm run build

RUN echo "*** Built Headlamp with version: ***"
RUN cat ./frontend/.env

# Backwards compatibility, move plugin folder to only copy matching plugins.
RUN mv plugins plugins-old || true

# Copy a .plugins folder if it is there to ./plugins, otherwise create an empty one.
# This is a Dockerfile quirky way to copy a folder if it exists, but also not fail if it is empty.
COPY ./.plugi*s ./plugins
RUN mkdir -p ./plugins

# Backwards compatibility, copy any matching plugins found inside "./plugins-old" into "./plugins".
# They should match plugins-old/MyFolder/main.js, otherwise they are not copied.
RUN for i in $(find ./plugins-old/*/main.js); do plugin_name=$(echo $i|cut -d'/' -f3); mkdir -p plugins/$plugin_name; cp $i plugins/$plugin_name; done
RUN for i in $(find ./plugins-old/*/package.json); do plugin_name=$(echo $i|cut -d'/' -f3); mkdir -p plugins/$plugin_name; cp $i plugins/$plugin_name; done

# Headlamp BBT自带的插件与翻译资源。
FROM frontend-build AS bbt-plugins
WORKDIR /headlamp/plugins/bbt/headlamp-plus
COPY ./plugins/bbt/headlamp-plus/package*.json ./
RUN --mount=type=cache,target=/root/.npm npm ci
COPY ./plugins/bbt/headlamp-plus ./
COPY ./frontend/src/lib/units.ts /headlamp/frontend/src/lib/units.ts
COPY ./frontend/src/lib/k8s/podDisplayPhase.ts /headlamp/frontend/src/lib/k8s/podDisplayPhase.ts
COPY ./frontend/src/lib/k8s/eventReason.ts /headlamp/frontend/src/lib/k8s/eventReason.ts
COPY ./frontend/src/lib/k8s/gpu /headlamp/frontend/src/lib/k8s/gpu
RUN npm run build
WORKDIR /headlamp/plugins/bbt/gpu-monitor
COPY ./plugins/bbt/gpu-monitor/package*.json ./
RUN --mount=type=cache,target=/root/.npm npm ci
COPY ./plugins/bbt/gpu-monitor ./
RUN npm run build
WORKDIR /headlamp/plugins/bbt/volcano-queued
COPY ./plugins/bbt/volcano-queued/package*.json ./
RUN --mount=type=cache,target=/root/.npm npm ci
COPY ./plugins/bbt/volcano-queued ./
RUN npm run build

# Static (officially shipped) plugins
FROM --platform=${BUILDPLATFORM} frontend-build AS static-plugins
RUN apt-get update && apt-get install -y --no-install-recommends git
WORKDIR /tools
COPY ./plugins/bbt/bundled/package*.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev
COPY ./plugins/bbt/bundled/ ./
COPY ./container/build-manifest.json ./
COPY --from=bbt-plugins /headlamp/plugins/bbt/volcano-queued/dist/main.js /tools/volcano-queued.main.js
RUN --mount=type=cache,target=/root/.npm HEADLAMP_BBT_PLUGIN_MANIFEST=/tools/build-manifest.json HEADLAMP_BBT_VOLCANO_ADDON=/tools/volcano-queued.main.js node prepare.mjs /plugins

FROM image-base AS final

# Create the non-root user
RUN if command -v apt-get > /dev/null; then \
    apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    && addgroup --system headlamp \
    && adduser --system --ingroup headlamp headlamp \
    && rm -rf /var/lib/apt/lists/*; \
    else \
    addgroup -S headlamp \
    && adduser -S headlamp -G headlamp; \
    fi

COPY --from=backend-build --link /headlamp/backend/headlamp-server /headlamp/headlamp-server
COPY --from=frontend --link /headlamp/frontend/build /headlamp/frontend
COPY --from=frontend --link /headlamp/plugins /headlamp/plugins
COPY --from=static-plugins --link /plugins /headlamp/static-plugins
COPY --from=bbt-plugins --link /headlamp/.plugins/headlamp-plus /headlamp/static-plugins/headlamp-plus
COPY --from=bbt-plugins --link /headlamp/.plugins/headlamp-gpu-monitor /headlamp/static-plugins/headlamp-gpu-monitor

RUN chown -R headlamp:headlamp /headlamp
USER headlamp

EXPOSE 4466

ENV HEADLAMP_STATIC_PLUGINS_DIR=/headlamp/static-plugins
ENTRYPOINT ["/headlamp/headlamp-server", "-html-static-dir", "/headlamp/frontend", "-plugins-dir", "/headlamp/plugins"]
