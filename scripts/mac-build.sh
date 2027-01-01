#!/bin/bash
# Build the playtest's macOS app on a Mac, for when GitHub has no macOS machine free.
# The same steps as the build-macos job in .github/workflows/build-windows.yml.
#
#   bash scripts/mac-build.sh            build it and say where it is; nothing is uploaded
#   bash scripts/mac-build.sh --upload   then upload it WITH GitHub's Windows build of the same
#                                        commit, to the playtest's dev-private branch (asks first)
#   bash scripts/mac-build.sh --check    only check that this Mac has what it needs
#
# It builds the newest commit of steam-publishing (what GitHub builds) in a copy of its own,
# ~/tandemonium-mac-build, so your working folder is never touched. docs/mac-build.md has the setup.
# Keep it working on macOS's own bash 3.2.
set -euo pipefail

REPO="petegordon/tandemonium"
REPO_URL="https://github.com/$REPO.git"
BRANCH="steam-publishing"
APP_ID="4510250"; WIN_DEPOT="4510251"; MAC_DEPOT="4510252"
STEAM_BRANCH="dev-private"          # the only branch this can set; default is set by hand in Steamworks
WORK="${TANDEMONIUM_MAC_BUILD_DIR:-$HOME/tandemonium-mac-build}"
KEY_FILE="$HOME/.tandemonium-tourist-key"

say()  { printf '\n== %s\n' "$*"; }
die()  { printf '\nSTOPPED: %s\n' "$*" >&2; exit 1; }

UPLOAD=no; CHECK=no
for a in "$@"; do
  case "$a" in
    --upload) UPLOAD=yes ;;
    --check)  CHECK=yes ;;
    -h|--help) sed -n '2,13p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) die "I don't know the option $a (--upload, --check)" ;;
  esac
done

# ---- what this Mac needs ----
say "Checking this Mac"
[ "$(uname -s)" = "Darwin" ] || die "this only works on a Mac"
missing=0
need() { if command -v "$1" >/dev/null 2>&1; then echo "  ok       $1"; else echo "  MISSING  $1: $2"; missing=1; fi; }
if xcode-select -p >/dev/null 2>&1; then echo "  ok       Apple command line tools"
else echo "  MISSING  Apple command line tools: run  xcode-select --install"; missing=1; fi
need git "comes with  xcode-select --install"
need node "install Node 24 from https://nodejs.org"
need codesign "comes with macOS"
need lipo "comes with  xcode-select --install"
need iconutil "comes with macOS"
if command -v node >/dev/null 2>&1; then
  v=$(node -p 'process.versions.node.split(".")[0]')
  [ "$v" = 24 ] || echo "  note     Node is version $v; GitHub builds with 24"
fi
if [ -n "${TOURIST_MAPS_KEY:-}" ] || [ -s "$KEY_FILE" ]; then echo "  ok       World Tourist key"; HAVE_KEY=yes
else echo "  note     no World Tourist key in $KEY_FILE: World Tourist would be off in this build"; HAVE_KEY=no; fi
if [ "$UPLOAD" = yes ] || [ "$CHECK" = yes ]; then
  need gh "for --upload: install from https://cli.github.com, then  gh auth login"
  if command -v gh >/dev/null 2>&1 && ! gh auth status >/dev/null 2>&1; then echo "  MISSING  GitHub sign-in: run  gh auth login"; missing=1; fi
fi
[ "$missing" = 0 ] || die "install what is missing above, then run this again"
[ "$CHECK" = no ] || { say "Ready to build and upload"; exit 0; }
[ "$UPLOAD" = no ] || [ "$HAVE_KEY" = yes ] || die "put the World Tourist key in $KEY_FILE before uploading, or Mac players lose World Tourist (docs/mac-build.md)"

# ---- the exact code GitHub builds ----
say "Getting the newest $BRANCH"
SRC="$WORK/src"
mkdir -p "$WORK"
[ -d "$SRC/.git" ] || git clone --filter=blob:none --no-checkout "$REPO_URL" "$SRC"
cd "$SRC"
git fetch --quiet origin "+refs/heads/$BRANCH:refs/remotes/origin/$BRANCH"
git checkout --quiet --force --detach "origin/$BRANCH"
git clean -fdxq                     # a clean copy every time, as on GitHub
SHA=$(git rev-parse HEAD); SHORT=$(git rev-parse --short HEAD)
echo "  $SHORT  $(git log -1 --format=%s)"

# ---- build: the steps of build-macos ----
say "Installing packages"
npm ci
npm run download-vendors
say "Building"
VERSION="v.$SHORT | $(date '+%m-%d-%Y %H:%M') | mac"
sed -i '' -E "s#id=\"lobby-version\">[^<]+#id=\"lobby-version\">$VERSION#" index.html
npm run build-desktop
if [ -z "${TOURIST_MAPS_KEY:-}" ] && [ -s "$KEY_FILE" ]; then TOURIST_MAPS_KEY=$(tr -d '[:space:]' < "$KEY_FILE"); fi
TOURIST_MAPS_KEY="${TOURIST_MAPS_KEY:-}" node scripts/write-tourist-key.js
unset TOURIST_MAPS_KEY
bash scripts/make-icns.sh
npx electron-forge package --platform darwin --arch universal

say "Signing and checking"
APP="$SRC/out/Tandemonium-darwin-universal/Tandemonium.app"
[ -d "$APP" ] || die "the build made no Tandemonium.app"
# Only Mach-O files: koffi also ships Linux/Windows .node files, and signing those stores the
# signature in xattrs, which Steam drops.
find "$APP/Contents/Resources" -type f \( -name '*.node' -o -name '*.dylib' \) | while read -r f; do
  if file "$f" | grep -q Mach-O; then codesign --force --sign - "$f"; fi
done
codesign --force --deep --sign - "$APP"
codesign --verify --deep --strict "$APP"
ARCHS=$(lipo -archs "$APP/Contents/MacOS/Tandemonium")
case "$ARCHS" in *arm64*) ;; *) die "no Apple Silicon half in the app ($ARCHS)" ;; esac
case "$ARCHS" in *x86_64*) ;; *) die "no Intel half in the app ($ARCHS)" ;; esac
echo "  signed, $ARCHS"

say "Built: $APP"
if [ "$UPLOAD" = no ]; then
  echo "Nothing was uploaded. To upload too:  bash scripts/mac-build.sh --upload"
  exit 0
fi

# ---- GitHub's Windows build of the same commit ----
# Always both depots: Valve doesn't say what players get from a build that leaves one out.
say "Getting GitHub's Windows build of $SHORT"
BUILDS="$WORK/builds"
rm -rf "$BUILDS"; mkdir -p "$BUILDS/windows" "$BUILDS/macos"
got=no
for run in $(gh run list -R "$REPO" --workflow build-windows.yml --commit "$SHA" -L 20 --json databaseId --jq '.[].databaseId'); do
  if gh run download "$run" -R "$REPO" -n tandemonium-win32-x64 -D "$BUILDS/windows" 2>/dev/null; then got=yes; echo "  from run $run"; break; fi
done
[ "$got" = yes ] || die "GitHub has no finished Windows build of $SHORT yet. Wait for its 'build' job, then run this again."
[ -n "$(find "$BUILDS/windows" -maxdepth 1 -iname '*.exe' -print -quit)" ] || die "the Windows build has no .exe in it"
cp -R "$APP" "$BUILDS/macos/"
for d in windows macos; do mkdir -p "$BUILDS/$d/steam_input"; cp steam/demo_input/*.vdf "$BUILDS/$d/steam_input/"; done

TIP=$(git ls-remote "$REPO_URL" "refs/heads/$BRANCH" | cut -f1)
[ "$TIP" = "$SHA" ] || die "$BRANCH has moved on while this was building. Run it again for the newest."

# ---- Steam ----
STEAMCMD="$WORK/steamcmd/steamcmd.sh"
if [ ! -x "$STEAMCMD" ]; then
  say "Getting Valve's steamcmd"
  mkdir -p "$WORK/steamcmd"
  curl -fsSL https://steamcdn-a.akamaihd.net/client/installer/steamcmd_osx.tar.gz | tar -xzf - -C "$WORK/steamcmd"
fi
"$STEAMCMD" +quit >/dev/null 2>&1 || true      # the first run updates itself

USER_FILE="$WORK/steam-user"
STEAM_USER="${STEAM_USERNAME:-}"
if [ -z "$STEAM_USER" ] && [ -s "$USER_FILE" ]; then STEAM_USER=$(cat "$USER_FILE"); fi
if [ -z "$STEAM_USER" ]; then printf 'Steam account name that uploads builds: '; read -r STEAM_USER; fi
[ -n "$STEAM_USER" ] || die "no Steam account name"

VDF="$WORK/app_build.vdf"
cat > "$VDF" <<VDF
"AppBuild"
{
  "AppID" "$APP_ID"
  "Desc" "Build $SHA from $BRANCH (Windows + macOS, Mac built by hand)"
  "SetLive" "$STEAM_BRANCH"
  "ContentRoot" "$BUILDS"
  "BuildOutput" "$WORK/steam-output"
  "Depots"
  {
    "$WIN_DEPOT" { "FileMapping" { "LocalPath" "./windows/*" "DepotPath" "." "recursive" "1" } }
    "$MAC_DEPOT" { "FileMapping" { "LocalPath" "./macos/*" "DepotPath" "." "recursive" "1" } }
  }
}
VDF

say "Ready: $SHORT, Windows + macOS, to the playtest's $STEAM_BRANCH branch"
printf 'Upload it to Steam now? Type yes: '
read -r answer
[ "$answer" = yes ] || die "not uploaded. The app is still at $APP"
# steamcmd itself asks for the password and the Steam Guard code the first time, and remembers the
# sign-in. This script never sees or stores them.
"$STEAMCMD" +login "$STEAM_USER" +run_app_build "$VDF" +quit | tee "$WORK/steamcmd.log"
# steamcmd can exit 0 on a failed login or build.
grep -q "Successfully finished AppID $APP_ID build" "$WORK/steamcmd.log" || die "Steam didn't take the build: see $WORK/steamcmd.log"
echo "$STEAM_USER" > "$USER_FILE"
say "On Steam: $(grep -o 'BuildID [0-9]*' "$WORK/steamcmd.log" | tail -1), branch $STEAM_BRANCH"
