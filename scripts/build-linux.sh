#!/bin/sh
# Build the addon natively inside a Linux container (CI runs it in node:22-bullseye and node:22-alpine).
set -eu
if command -v apk >/dev/null; then
  apk add --no-cache build-base cmake perl linux-headers curl git
  # A cdylib on musl must link libc dynamically.
  export RUSTFLAGS="-C target-feature=-crt-static"
  # napi-rs names a cross linker for musl targets; this is a native build, so use the system gcc.
  export CARGO_TARGET_AARCH64_UNKNOWN_LINUX_MUSL_LINKER=gcc CARGO_TARGET_X86_64_UNKNOWN_LINUX_MUSL_LINKER=gcc
else
  # Kitware's cmake release: Debian bullseye's mirror is archived.
  curl -sSfL "https://github.com/Kitware/CMake/releases/download/v3.31.6/cmake-3.31.6-linux-$(uname -m).tar.gz" \
    | tar xz --strip-components=1 -C /usr/local
fi
curl -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal --default-toolchain stable
. "$HOME/.cargo/env"
npx napi build --platform --release --manifest-path native/Cargo.toml --output-dir native --no-js
