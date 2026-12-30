FROM node:26.15.1-bookworm-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends make \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /opt/infection/devTools/mutator-performance-review

COPY Makefile .npmrc package.json package-lock.json ./
RUN make install

COPY biome.json tsconfig.json vite.config.ts index.html ./
COPY src src
COPY testdata testdata

EXPOSE 8000
CMD ["make", "serve", "HOST=0.0.0.0"]
