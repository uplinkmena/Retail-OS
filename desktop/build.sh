#!/usr/bin/env bash
# Builds the Windows installer, on Linux, with docker: desktop/out/UPLINKO-Retail-OS-Setup-<version>.exe
#   node.exe (win-x64) + the server and the web app + their Windows node_modules + PostgreSQL's Windows
#   binaries (bin/lib/share only) + WinSW for the service + the setup scripts, packed by NSIS.
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT=$PWD
# shellcheck disable=SC1091
source desktop/versions.env
VERSION=$(sed -n 's/^ *"version": "\([^"]*\)".*/\1/p' package.json | head -1)
CACHE=$ROOT/desktop/.cache STAGE=$ROOT/desktop/.stage OUT=$ROOT/desktop/out
UIDGID="$(id -u):$(id -g)"
rm -rf "$STAGE"; mkdir -p "$CACHE" "$OUT" "$STAGE"/payload/{app,node,pgsql,winsw,setup,launcher}
say() { printf '\n== %s\n' "$*"; }
# UPDATE_ONLY=1: the signed update file alone, for a small fix shops take from «التحديثات» (no WebView2, no installer: minutes, not 20)
UPDATE_ONLY=${UPDATE_ONLY:-0}

fetch() { # url name sha256
  local f="$CACHE/$2"
  if [ ! -s "$f" ]; then curl -fsSL --retry 3 -o "$f.part" "$1"; mv "$f.part" "$f"; fi
  local got; got=$(sha256sum "$f" | cut -d' ' -f1)
  if [ -n "$3" ] && [ "$got" != "$3" ]; then echo "checksum mismatch for $2: $got"; rm -f "$f"; exit 1; fi
  [ -n "$3" ] || echo "   pin this in versions.env: $2 sha256=$got"
}

say "tools image"
docker build -q -t ros-desktop-tools -f desktop/tools.Dockerfile desktop >/dev/null
tools() { docker run --rm -u "$UIDGID" -v "$ROOT:/w" -w /w ros-desktop-tools "$@"; }

say "downloads"
fetch "https://nodejs.org/dist/v$NODE_VERSION/node-v$NODE_VERSION-win-x64.zip" "node-$NODE_VERSION.zip" "$NODE_SHA256"
fetch "https://get.enterprisedb.com/postgresql/postgresql-$PG_VERSION-windows-x64-binaries.zip" "pgsql-$PG_VERSION.zip" "$PG_SHA256"
fetch "https://github.com/winsw/winsw/releases/download/v$WINSW_VERSION/WinSW-x64.exe" "winsw-$WINSW_VERSION.exe" "$WINSW_SHA256"
# PostgreSQL's Windows build needs Microsoft's VC++ runtime; the installer runs this silently (it skips itself when a newer one is there)
fetch "$VCREDIST_URL" "vc_redist.x64.exe" "$VCREDIST_SHA256"
# the program's window carries its own WebView2 engine: it opens with no internet and no Edge (desktop/shell/src/main.rs)
fetch "$WEBVIEW2_FIXED_URL" "webview2-$WEBVIEW2_FIXED_VERSION.x64.cab" "$WEBVIEW2_FIXED_SHA256"

say "server + web app, with their Windows modules"
# the Linux modules for building come from the same volumes the checks use (no download) — mounted AT node_modules,
# because a module resolved through a folder of another name cannot find its neighbours; only the Windows runtime
# modules are fetched, into a kept npm cache, with patience for a slow line
docker volume create ros-desktop-npm >/dev/null
docker run --rm -v "$ROOT:/src:ro" -v "$STAGE/payload/app:/out" -v retail-dev-api-nm:/b/node_modules -v retail-dev-web-nm:/b/web/node_modules -v ros-desktop-npm:/root/.npm node:22-alpine sh -euc "
  cd /b
  tar -C /src --exclude=node_modules --exclude=dist --exclude=.git -cf - package.json package-lock.json tsconfig.json src migrations web | tar -xf -
  npm run build --silent
  (cd web && npx vite build --logLevel error)
  mkdir prod && cp package.json package-lock.json prod/
  (cd prod && npm ci --omit=dev --os=win32 --cpu=x64 --no-audit --no-fund --loglevel=error --fetch-retries=6 --fetch-timeout=300000 --fetch-retry-maxtimeout=120000)
  test -d prod/node_modules/@img/sharp-win32-x64 || { echo 'sharp has no Windows build in node_modules'; exit 1; }
  # nothing a running program needs: tests, benchmarks, docs, source maps, TypeScript sources — and any name
  # outside plain ASCII, which the Linux makensis cannot pack (the send module ships a fixture called 'snow ☃')
  find prod/node_modules -mindepth 2 -type d \( -name test -o -name tests -o -name __tests__ -o -name benchmark -o -name benchmarks -o -name example -o -name examples -o -name docs -o -name doc -o -name coverage -o -name .github \) -prune -exec rm -rf {} +
  find prod/node_modules -type f \( -name '*.md' -o -name '*.markdown' -o -name '*.map' -o -name '*.ts' -o -name '.npmignore' -o -name '.eslintrc*' -o -name '.travis.yml' \) -delete
  find prod/node_modules -depth -name '*[! -~]*' -exec rm -rf {} + 2>/dev/null || true
  cp -r dist migrations package.json /out/ && cp -r prod/node_modules /out/node_modules && mkdir -p /out/web && cp -r web/dist /out/web/dist
  # which node_modules this is: an update that leaves them out may only land on a copy with the very same set
  sha256sum package-lock.json | cut -d' ' -f1 > /out/.modules-sha
  chown -R $UIDGID /out"

say "node.exe, PostgreSQL, WinSW"
tools sh -euc "
  unzip -p desktop/.cache/node-$NODE_VERSION.zip node-v$NODE_VERSION-win-x64/node.exe > desktop/.stage/payload/node/node.exe
  unzip -q desktop/.cache/pgsql-$PG_VERSION.zip 'pgsql/bin/*' 'pgsql/lib/*' 'pgsql/share/*' -d desktop/.stage/pg
  mv desktop/.stage/pg/pgsql/* desktop/.stage/payload/pgsql/ && rm -rf desktop/.stage/pg
  cp desktop/.cache/winsw-$WINSW_VERSION.exe desktop/.stage/payload/winsw/RetailOS.exe
  cp desktop/service/RetailOS.xml desktop/.stage/payload/winsw/RetailOS.xml
  cp desktop/.cache/vc_redist.x64.exe desktop/.stage/payload/setup/vc_redist.x64.exe"

if [ "$UPDATE_ONLY" != 1 ]; then
say "the window's engine (WebView2 $WEBVIEW2_FIXED_VERSION, carried with the program)"
tools sh -euc "
  rm -rf desktop/.stage/wv && mkdir -p desktop/.stage/wv
  cabextract -q -d desktop/.stage/wv desktop/.cache/webview2-$WEBVIEW2_FIXED_VERSION.x64.cab
  mv desktop/.stage/wv/Microsoft.WebView2.FixedVersionRuntime.$WEBVIEW2_FIXED_VERSION.x64 desktop/.stage/payload/webview2 && rm -rf desktop/.stage/wv
  test -s desktop/.stage/payload/webview2/msedgewebview2.exe"
echo "   $(du -sh desktop/.stage/payload/webview2 | cut -f1) in $(find desktop/.stage/payload/webview2 -type f | wc -l) files"
fi

say "licence keys"
# the public keys this build verifies licences with (desktop/license-keys.pem, kept out of git: a test build and a build for sale carry different ones)
if [ -s desktop/license-keys.pem ]; then
  cp desktop/license-keys.pem desktop/.stage/payload/app/license-keys.pem
  echo "   carries $(grep -c 'BEGIN PUBLIC KEY' desktop/license-keys.pem) licence key(s) — it activates only with a licence signed by them"
else
  echo "   !! desktop/license-keys.pem is missing: this build cannot verify any licence on its own (only a Control Center could activate it)"
fi

say "Control Center keys"
# the Control Center's public keys (desktop/control-keys.json, in git: they are public and the same for every build) — what lets this
# build read a code issued from the «بدون إنترنت» page in the Control Center. Refresh: curl <control>/.well-known/uplink-license-keys.json
if [ -s desktop/control-keys.json ]; then
  cp desktop/control-keys.json desktop/.stage/payload/app/control-keys.json
  echo "   carries $(grep -o '"kid"' desktop/control-keys.json | wc -l) Control Center key(s) — it reads codes issued from the Control Center with no line to it"
else
  echo "   !! desktop/control-keys.json is missing: this build cannot read a code issued from the Control Center until it has been online once"
fi

say "setup scripts, launcher, icon"
tools sh -euc "
  for f in desktop/setup/*.ps1; do { printf '\357\273\277'; sed 's/\$/\r/' \"\$f\"; } > desktop/.stage/payload/setup/\$(basename \"\$f\"); done
  { printf '\377\376'; sed 's/\$/\r/' desktop/launcher/open.vbs | iconv -f UTF-8 -t UTF-16LE; } > desktop/.stage/payload/launcher/open.vbs
  rsvg-convert -w 256 -h 256 web/public/icons/icon.svg -o desktop/.stage/icon.png
  convert desktop/.stage/icon.png -define icon:auto-resize=256,128,64,48,32,16 desktop/.stage/payload/setup/uplinko.ico
  rsvg-convert -w 104 -h 104 web/public/icons/icon.svg -o desktop/.stage/mark.png
  convert -size 164x314 xc:'#0E1A2B' desktop/.stage/mark.png -gravity center -geometry +0-36 -composite -type TrueColor BMP3:desktop/.stage/wizard.bmp"

say "the program's own window"
# desktop/shell/build.sh makes desktop/.cache/UPLINKO.exe (Tauri + WebView2). Without it the shortcuts open Edge in app mode, as before.
HAVE_SHELL=""
if [ -s desktop/.cache/UPLINKO.exe ]; then
  cp desktop/.cache/UPLINKO.exe desktop/.stage/payload/launcher/UPLINKO.exe
  HAVE_SHELL="-DHAVE_SHELL=1"
  echo "   carries the program's own window ($(du -h desktop/.cache/UPLINKO.exe | cut -f1))"
else
  echo "   !! desktop/.cache/UPLINKO.exe is missing (run desktop/shell/build.sh): the shortcuts will open Edge in app mode instead"
fi

if [ "$UPDATE_ONLY" = 1 ]; then
say "installer: skipped (UPDATE_ONLY=1)"
else
say "installer"
# makensis reads a script as UTF-8 only with a BOM; the Arabic in it needs that
{ printf '\357\273\277'; cat desktop/installer/setup.nsi; } > "$STAGE/setup.nsi"
# shellcheck disable=SC2086
tools makensis -V2 $HAVE_SHELL -DVERSION="$VERSION" -DSTAGE=/w/desktop/.stage -DOUTFILE="/w/desktop/out/UPLINKO-Retail-OS-Setup-$VERSION.exe" desktop/.stage/setup.nsi
ls -la "$OUT/UPLINKO-Retail-OS-Setup-$VERSION.exe"
du -sh "$STAGE/payload"/* | sort -h
fi

say "update file (for shops already running the program)"
# The same signed file goes to UPLINKO Control (the online update) and to a shop with no line (flash drive or WhatsApp).
# It is signed here, on web01, where the key lives: read once by a throwaway container with no network, never kept in an image.
UPDATE_KEY=${UPDATE_KEY:-/root/.uplinko-update-key/update-signing.pem}
MIN_FROM=${UPDATE_MIN_FROM:-0.36.0}
newer() { [ "$(printf '%s\n%s\n' "$1" "$2" | sort -V | tail -1)" = "$1" ] && [ "$1" != "$2" ]; }
if ! newer "$VERSION" "$MIN_FROM"; then
  echo "   $VERSION is the first version with the updater: shops get it from the installer, there is nothing older to update"
elif [ ! -r "$UPDATE_KEY" ]; then
  echo "   !! no signing key at $UPDATE_KEY: no update file was made (the installer above is still good)"
else
  NOTES=desktop/release-notes/$VERSION.txt
  [ -s "$NOTES" ] || { echo "   !! $NOTES is missing: write what is new (plain Arabic, one line each) before releasing"; exit 1; }
  WIN=""
  if [ "${UPDATE_WITH_WINDOW:-0}" = 1 ] && [ -s desktop/.cache/UPLINKO.exe ]; then WIN="--launcher desktop/.cache/UPLINKO.exe"; fi
  # shellcheck disable=SC2086
  docker run --rm --network none -u "$UIDGID" -v "$ROOT:/w" -v "$(dirname "$UPDATE_KEY"):/key:ro" -w /w node:22-alpine \
    node desktop/.stage/payload/app/dist/updater/pack-cli.js pack --app desktop/.stage/payload/app \
      --out "desktop/out/UPLINKO-Retail-OS-$VERSION.uplinko" --version "$VERSION" --min-from "$MIN_FROM" --node "$NODE_VERSION" \
      --modules-sha "$(cat desktop/.stage/payload/app/.modules-sha)" --notes "$NOTES" \
      --key "/key/$(basename "$UPDATE_KEY")" --kid "$(cat "$(dirname "$UPDATE_KEY")/kid")" $WIN
fi
