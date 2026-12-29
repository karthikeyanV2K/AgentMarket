#!/bin/sh
set -eu
# Works in a local Rust environment or the Cloudflare Workers build image.
export PATH="$HOME/.cargo/bin:$PATH"
command -v cargo >/dev/null || { echo 'Rust/cargo is required for this Worker build.' >&2; exit 1; }
rustup target add wasm32-unknown-unknown
if ! command -v worker-build >/dev/null || ! worker-build --version 2>/dev/null | grep -q '0.10.0'; then
  cargo install worker-build --version 0.10.0 --locked
fi
worker-build --release --no-opt
