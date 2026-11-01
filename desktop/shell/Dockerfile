# Builds the program's window for Windows, on Linux: Rust, and cargo-xwin, which fetches Microsoft's C runtime and Windows SDK pieces on first use.
# Nothing is kept inside the image except the tools; the downloads and the compiled crates live in the folder mounted at /cache.
FROM rust:1-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends clang lld llvm ca-certificates curl pkg-config \
 && rm -rf /var/lib/apt/lists/* \
 && rustup target add x86_64-pc-windows-msvc \
 && cargo install --locked cargo-xwin
ENV XWIN_CACHE_DIR=/cache/xwin CARGO_HOME=/cache/cargo CARGO_TARGET_DIR=/cache/target
