#!/bin/sh
# Readies a checkout lease placed on a peer for the app's suite or the engine's gate (lease.toml, [place]): the peer's
# journal .venv as the checkout's, and the app's packages, installed only when package-lock.json changed since the last
# install there (placement keeps node_modules between runs). npm blocks esbuild's install script, so its binary is
# fetched by hand, as in every checkout.
set -eu
cd "$(git rev-parse --show-toplevel)"
ln -sfn "$HOME/dev/python/journal/.venv" .venv
cd learnharness
lock="$(git hash-object package-lock.json)"
if [ "$(cat node_modules/.lease-prepared 2>/dev/null)" != "$lock" ]; then
	npm ci --prefer-offline --no-audit --no-fund
	node node_modules/esbuild/install.js
	echo "$lock" > node_modules/.lease-prepared
fi
