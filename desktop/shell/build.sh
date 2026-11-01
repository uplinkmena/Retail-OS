#!/usr/bin/env bash
# Builds UPLINKO.exe — the program's own window (Tauri + WebView2) — on Linux, for Windows 10/11 64-bit.
#   needs docker, and the internet the first time (Rust crates, Microsoft's SDK pieces); later builds reuse $KEEP.
#   result: desktop/.cache/UPLINKO.exe, which desktop/build.sh packs into the installer.
set -euo pipefail
cd "$(dirname "$0")/../.."
ROOT=$PWD
KEEP=${SHELL_KEEP:-$HOME/.cache/uplinko-shell}
say() { printf '\n== %s\n' "$*"; }
mkdir -p "$KEEP"/cargo "$KEEP"/xwin "$KEEP"/target desktop/.cache desktop/shell/icons

say "icon (the same one the installer uses)"
docker build -q -t ros-desktop-tools -f desktop/tools.Dockerfile desktop >/dev/null
docker run --rm -u "$(id -u):$(id -g)" -v "$ROOT:/w" -w /w ros-desktop-tools sh -euc "
  rsvg-convert -w 256 -h 256 web/public/icons/icon.svg -o desktop/shell/icons/icon.png
  convert desktop/shell/icons/icon.png -define icon:auto-resize=256,128,64,48,32,16 desktop/shell/icons/icon.ico"

say "builder image"
docker build -q -t uplinko-shell-builder -f desktop/shell/Dockerfile desktop/shell >/dev/null

say "compile (the first time takes a while: the Rust crates and the Windows SDK pieces are downloaded)"
# capped, because this runs on the same machine as the shops' own servers
docker run --rm --cpus "${SHELL_CPUS:-6}" --memory "${SHELL_MEM:-5g}" --memory-swap "${SHELL_MEM:-5g}" --cpu-shares 256 \
  -e XWIN_ACCEPT_LICENSE=1 -v "$ROOT/desktop/shell:/src" -v "$KEEP:/cache" -w /src uplinko-shell-builder \
  cargo xwin build --release --target x86_64-pc-windows-msvc --features custom-protocol

cp "$KEEP/target/x86_64-pc-windows-msvc/release/uplinko.exe" desktop/.cache/UPLINKO.exe
ls -la desktop/.cache/UPLINKO.exe
