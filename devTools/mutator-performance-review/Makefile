.DEFAULT_GOAL := help
MAKEFLAGS += --warn-undefined-variables --no-builtin-rules

HOST ?= localhost
FORMAT_FILES := src vite.config.ts biome.json package.json tsconfig.json

.PHONY: help
help:
	@printf "\033[33mUsage:\033[0m\n  make TARGET\n\n\033[32m#\n# Commands\n"
	@width=$${COLUMNS:-$$(stty size 2>/dev/null | cut -d' ' -f2)}; \
		printf '#%*s' "$$(( $${width:-80} - 1 ))" '' | tr ' ' '-'
	@printf "\033[0m\n\n"
	@awk -F ':.*## ' '/^[a-z-]+:.*## / {printf "\033[33m%-12s\033[0m %s\n", $$1 ":", $$2}' $(MAKEFILE_LIST)

.PHONY: check
check: autoreview test-unit ## Run all checks and tests

.PHONY: install
install: node_modules/.package-lock.json

node_modules/.package-lock.json: package.json package-lock.json .npmrc
	npm clean-install

.PHONY: serve
serve: install ## Start the review app on port 8000
	./node_modules/.bin/vite --host $(HOST)

.PHONY: cs
cs: install ## Format the source with Biome
	./node_modules/.bin/biome format --write $(FORMAT_FILES)

.PHONY: cs-check
cs-check: install ## Check formatting without modifying files
	./node_modules/.bin/biome format $(FORMAT_FILES)

.PHONY: tsc
tsc: install
	./node_modules/.bin/tsc --noEmit

.PHONY: biome
biome: install
	./node_modules/.bin/biome lint src vite.config.ts

.PHONY: audit
audit: ## Audit application dependencies
	npm audit --omit=dev

.PHONY: autoreview
autoreview: cs-check tsc biome audit ## Run style, static analysis and dependency checks

.PHONY: test-unit
test-unit: install ## Run the Vitest suite
	./node_modules/.bin/vitest run
