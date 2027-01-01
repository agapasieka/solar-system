# syntax=docker/dockerfile:1

# ---- stage 1: fetch the pinned three.js (lockfile) and stage the files to serve
FROM node:26.15.1-alpine AS vendor
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts
# three.js build + the addons main.js uses, with the bare 'three' import rewritten to a relative path
COPY scripts/vendor.sh ./
RUN sh vendor.sh /out/vendor

# ---- stage 2: unprivileged nginx (non-root, listens on 8080)
FROM nginxinc/nginx-unprivileged:1.30.6-alpine

ARG APP_VERSION=dev
ARG REVISION=unknown
ARG CREATED=unknown
LABEL org.opencontainers.image.title="solar-system" \
      org.opencontainers.image.description="Small three.js solar-system page served by unprivileged nginx" \
      org.opencontainers.image.version="${APP_VERSION}" \
      org.opencontainers.image.revision="${REVISION}" \
      org.opencontainers.image.created="${CREATED}" \
      org.opencontainers.image.url="https://github.com/agapasieka/solar-system" \
      org.opencontainers.image.source="https://github.com/agapasieka/solar-system" \
      org.opencontainers.image.licenses="MIT"

# Runtime defaults; override with -e (ConfigMap keys in Kubernetes)
ENV APP_VERSION=${APP_VERSION} \
    CLUSTER_NAME=local \
    ENVIRONMENT=local \
    PLANET_COLOR=#4da3ff \
    SUN_COLOR=#ffb347

COPY nginx/default.conf /etc/nginx/conf.d/default.conf
COPY nginx/security-headers.conf /etc/nginx/snippets/security-headers.conf
COPY docker-entrypoint.d/40-solar-config.sh /docker-entrypoint.d/40-solar-config.sh
COPY index.html /usr/share/nginx/html/index.html
COPY src/main.js src/ephemeris.js src/style.css /usr/share/nginx/html/
COPY --from=vendor /out/vendor/ /usr/share/nginx/html/vendor/

EXPOSE 8080
