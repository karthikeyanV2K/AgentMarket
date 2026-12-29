#!/bin/sh
set -eu

# Cloudflare Workers Builds does not preinstall Rust. Bootstrap from the official
# installer, pin the toolchain, and keep all installation inside the build home.
RUST_VERSION=1.101.0
WORKER_BUILD_VERSION=0.10.0
WASM_BINDGEN_VERSION=0.2.131
export CARGO_HOME="${CARGO_HOME:-$HOME/.cargo}"
export RUSTUP_HOME="${RUSTUP_HOME:-$HOME/.rustup}"
export PATH="$CARGO_HOME/bin:$PATH"

if ! command -v rustup >/dev/null 2>&1; then
  installer=$(mktemp)
  trap 'rm -f "$installer"' EXIT HUP INT TERM
  curl --proto '=https' --tlsv1.2 --retry 3 --fail --silent --show-error --location \
    https://sh.rustup.rs -o "$installer"
  sh "$installer" -y --no-modify-path --profile minimal --default-toolchain none
  rm -f "$installer"
  trap - EXIT HUP INT TERM
fi

# A local stable toolchain with the same exact compiler version can be reused.
if ! rustc --version 2>/dev/null | grep -q "^rustc $RUST_VERSION "; then
  rustup toolchain install "$RUST_VERSION" --profile minimal --target wasm32-unknown-unknown
  export RUSTUP_TOOLCHAIN="$RUST_VERSION"
fi
rustup target add wasm32-unknown-unknown
if ! command -v worker-build >/dev/null 2>&1 || ! worker-build --version 2>/dev/null | grep -qx "$WORKER_BUILD_VERSION"; then
  cargo install worker-build --version "$WORKER_BUILD_VERSION" --locked --force
fi
# Compile the exact CLI from crates.io rather than relying on a GitHub release
# binary being reachable from the build environment.
if ! command -v wasm-bindgen >/dev/null 2>&1 || ! wasm-bindgen --version 2>/dev/null | grep -qx "wasm-bindgen $WASM_BINDGEN_VERSION"; then
  cargo install wasm-bindgen-cli --version "$WASM_BINDGEN_VERSION" --locked --force
fi
export WASM_BINDGEN_BIN="$(command -v wasm-bindgen)"
worker-build --release --no-opt
