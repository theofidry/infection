FROM node:26.15.1-bookworm-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends make procps \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /opt/infection/devTools/mutator-performance-review

COPY Makefile .npmrc package.json package-lock.json ./
RUN --mount=type=cache,target=/opt/infection/devTools/mutator-performance-review/var/cache-npm make install

COPY biome.json stryker.config.json tsconfig.json vite.config.ts ./
COPY src src
COPY testdata testdata

EXPOSE 8000
CMD ["make", "serve", "HOST=0.0.0.0"]
