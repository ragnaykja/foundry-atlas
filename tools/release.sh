#!/usr/bin/env bash
#
# Release script for Wayfinder's Atlas (module id: wayfinders-atlas).
#
#   tools/release.sh patch|minor|major|X.Y.Z [-n "Release notes"] [--dry-run]
#
# Steps:
#   1. Safety checks: clean tree on main, commit identity is the GitHub noreply
#      address, no email addresses in history or tracked files.
#   2. Set version + download URL in module.json, commit, tag vX.Y.Z, push.
#   3. Build module.zip, create the GitHub release as your own account
#      (token from the git credential store) and upload module.json + module.zip.
#   4. Check that the manifest URL serves the new version.
#
set -euo pipefail

REPO="ragnaykja/foundry-wayfinders-atlas"
NOREPLY="125876369+ragnaykja@users.noreply.github.com"
AUTHOR_NAME="Ragnaykja"
# Files and folders that go into module.zip (missing ones are skipped)
PACKAGE_PATHS="module.json README.md CONTRIBUTORS.md LICENSE CHANGELOG.md scripts styles lang templates assets icons fonts packs"

API="https://api.github.com/repos/$REPO"
UPLOADS="https://uploads.github.com/repos/$REPO"
MANIFEST_URL="https://github.com/$REPO/releases/latest/download/module.json"

die()  { printf '\033[31m✖ %s\033[0m\n' "$*" >&2; exit 1; }
info() { printf '\033[36m▸ %s\033[0m\n' "$*"; }
ok()   { printf '\033[32m✔ %s\033[0m\n' "$*"; }

# ---------------------------------------------------------------- arguments
BUMP=""; NOTES=""; DRY_RUN=0
while [ $# -gt 0 ]; do
  case "$1" in
    -n|--notes) NOTES="${2:-}"; shift 2 ;;
    --dry-run)  DRY_RUN=1; shift ;;
    -h|--help)  sed -n '3,16p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *)          [ -z "$BUMP" ] || die "Unexpected argument: $1"; BUMP="$1"; shift ;;
  esac
done
[ -n "$BUMP" ] || die "Usage: tools/release.sh patch|minor|major|X.Y.Z [-n notes] [--dry-run]"

cd "$(git rev-parse --show-toplevel)"
for cmd in jq curl zip unzip; do command -v "$cmd" >/dev/null || die "$cmd is missing"; done

# ---------------------------------------------------------------- version
CURRENT=$(jq -r .version module.json)
IFS=. read -r MA MI PA <<EOF
$CURRENT
EOF
case "$BUMP" in
  patch) VERSION="$MA.$MI.$((PA + 1))" ;;
  minor) VERSION="$MA.$((MI + 1)).0" ;;
  major) VERSION="$((MA + 1)).0.0" ;;
  *)     echo "$BUMP" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+$' || die "Invalid version: $BUMP"; VERSION="$BUMP" ;;
esac
TAG="v$VERSION"
DOWNLOAD_URL="https://github.com/$REPO/releases/download/$TAG/module.zip"
info "Version $CURRENT → $VERSION ($TAG)"

# ---------------------------------------------------------------- safety checks
[ "$(git branch --show-current)" = "main" ] || die "Not on branch main"
[ -z "$(git status --porcelain)" ] || die "Working tree is not clean – commit or stash first"
git rev-parse -q --verify "refs/tags/$TAG" >/dev/null && die "Tag $TAG already exists"

[ "$(git config user.email)" = "$NOREPLY" ] || die "git user.email is not the noreply address. Run: git config user.email $NOREPLY"
[ "$(git config user.name)" = "$AUTHOR_NAME" ] || die "git user.name is not $AUTHOR_NAME. Run: git config user.name $AUTHOR_NAME"

LEAKED=$(git log --format='%ae%n%ce' | sort -u | grep -vx "$NOREPLY" || true)
[ -z "$LEAKED" ] || die "Commit history contains other email addresses – do NOT publish. Fix history first."

EMAILS=$(git grep -IhoE '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}' -- . ':!tools/release.sh' | grep -vx "$NOREPLY" || true)
[ -z "$EMAILS" ] || die "Tracked files contain email addresses – remove them before releasing."

if git grep -Iq "/Users/" -- . ':!tools/release.sh'; then die "Tracked files contain a local /Users/ path"; fi
ok "Safety checks passed"

git fetch -q origin main
[ "$(git rev-parse HEAD)" = "$(git rev-parse origin/main)" ] || [ "$(git merge-base HEAD origin/main)" = "$(git rev-parse origin/main)" ] \
  || die "origin/main has commits you don't have – pull first"

# ---------------------------------------------------------------- notes
PREV_TAG=$(git describe --tags --abbrev=0 2>/dev/null || true)
if [ -z "$NOTES" ]; then
  RANGE=${PREV_TAG:+$PREV_TAG..HEAD}
  NOTES=$(git log --format='- %s' ${RANGE:-HEAD} | grep -v '^- Release v' || true)
fi
BODY_TEXT=$(printf '%s\n\n**Manifest-URL:**\n```\n%s\n```\n' "$NOTES" "$MANIFEST_URL")

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

if [ "$DRY_RUN" = 1 ]; then
  PATHS=""; for p in $PACKAGE_PATHS; do [ -e "$p" ] && PATHS="$PATHS $p"; done
  # shellcheck disable=SC2086
  git archive --format=zip -o "$WORK/module.zip" HEAD $PATHS
  info "Dry run – nothing changed or published."
  echo "  Package contents:"; unzip -Z1 "$WORK/module.zip" | sed 's/^/    /'
  echo "  Release notes:"; printf '%s\n' "$BODY_TEXT" | sed 's/^/    /'
  exit 0
fi

# ---------------------------------------------------------------- token
TOKEN=$(printf 'protocol=https\nhost=github.com\n\n' | GIT_TERMINAL_PROMPT=0 git credential fill 2>/dev/null | sed -n 's/^password=//p')
[ -n "$TOKEN" ] || die "No GitHub credential found in the git credential store"
curl -sf -o /dev/null -H "Authorization: Bearer $TOKEN" "$API" || die "GitHub token cannot access $REPO"

# ---------------------------------------------------------------- bump, commit, tag, push
jq --arg v "$VERSION" --arg d "$DOWNLOAD_URL" '.version = $v | .download = $d' module.json > "$WORK/module.json"
cp "$WORK/module.json" module.json
git add module.json
git commit -q -m "Release $TAG"
git tag "$TAG"
git push -q origin main
git push -q origin "$TAG"
ok "Pushed commit and tag $TAG"

# ---------------------------------------------------------------- package
PATHS=""; for p in $PACKAGE_PATHS; do [ -e "$p" ] && PATHS="$PATHS $p"; done
# shellcheck disable=SC2086
git archive --format=zip -o "$WORK/module.zip" "$TAG" $PATHS
git show "$TAG:module.json" > "$WORK/module.json"
unzip -tq "$WORK/module.zip" >/dev/null || die "module.zip is corrupt"
ok "Built module.zip ($(wc -c < "$WORK/module.zip" | tr -d ' ') bytes)"

# ---------------------------------------------------------------- GitHub release
jq -n --arg tag "$TAG" --arg body "$BODY_TEXT" \
  '{tag_name: $tag, name: $tag, body: $body, draft: false, prerelease: false, make_latest: "true"}' > "$WORK/release.json"
HTTP=$(curl -s -o "$WORK/release-resp.json" -w '%{http_code}' \
  -H "Authorization: Bearer $TOKEN" -H "Accept: application/vnd.github+json" \
  --data @"$WORK/release.json" "$API/releases")
[ "$HTTP" = 201 ] || die "Creating the release failed (HTTP $HTTP): $(jq -r .message "$WORK/release-resp.json")"
RELEASE_ID=$(jq -r .id "$WORK/release-resp.json")
RELEASE_URL=$(jq -r .html_url "$WORK/release-resp.json")
ok "Release created by $(jq -r .author.login "$WORK/release-resp.json")"

for f in module.json module.zip; do
  case "$f" in *.zip) CT=application/zip ;; *) CT=application/json ;; esac
  HTTP=$(curl -s -o "$WORK/upload.json" -w '%{http_code}' \
    -H "Authorization: Bearer $TOKEN" -H "Content-Type: $CT" \
    --data-binary @"$WORK/$f" "$UPLOADS/releases/$RELEASE_ID/assets?name=$f")
  [ "$HTTP" = 201 ] || die "Uploading $f failed (HTTP $HTTP)"
  ok "Uploaded $f"
done

# ---------------------------------------------------------------- verify
LIVE=""
for _ in 1 2 3 4 5; do
  LIVE=$(curl -sL "$MANIFEST_URL" | jq -r .version 2>/dev/null || true)
  [ "$LIVE" = "$VERSION" ] && break
  sleep 3
done
[ "$LIVE" = "$VERSION" ] || die "Manifest URL still serves version '$LIVE' – check the release page"
curl -sfL -o "$WORK/check.zip" "$DOWNLOAD_URL" && cmp -s "$WORK/check.zip" "$WORK/module.zip" || die "Download URL does not serve the uploaded zip"

ok "Manifest serves $VERSION, download verified"
echo
echo "  $RELEASE_URL"
echo "  Manifest: $MANIFEST_URL"
