#!/usr/bin/env bash
# Builds and deploys the dashboard/bot into /opt/discord-logger on prohosting.
# Runs from a checked-out repository (e.g. Forgejo Actions host runner).
set -euo pipefail

cd "$(dirname "$0")/.."
export PATH="/usr/local/bin:/usr/bin:/bin:${PATH:-}"

DEST="${DEPLOY_DEST:-/opt/discord-logger}"

node --version
npm --version

echo "== Installing dependencies =="
npm ci --no-audit --no-fund
npm --prefix dashboard-ui ci --no-audit --no-fund

echo "== Typecheck / build backend =="
npm run typecheck
npx tsup

echo "== Build frontend =="
npm --prefix dashboard-ui run build

echo "== Deploying backend =="
install -o discordlog -g discordlog -m 640 dist/main.js "$DEST/dist/main.js"

rm -rf "$DEST/dist/migrations.new" "$DEST/dist/migrations.old"
cp -r src/database/migrations "$DEST/dist/migrations.new"
if [ -d "$DEST/dist/migrations" ]; then
  mv "$DEST/dist/migrations" "$DEST/dist/migrations.old"
fi
mv "$DEST/dist/migrations.new" "$DEST/dist/migrations"
rm -rf "$DEST/dist/migrations.old"
chown -R root:discordlog "$DEST/dist/migrations"
chmod -R g+rX,o-rwx "$DEST/dist/migrations"

echo "== Deploying frontend =="
rm -rf "$DEST/dashboard-ui/dist.new" "$DEST/dashboard-ui/dist.old"
mkdir -p "$DEST/dashboard-ui/dist.new"
cp -r dashboard-ui/dist/. "$DEST/dashboard-ui/dist.new/"
if [ -d "$DEST/dashboard-ui/dist" ]; then
  mv "$DEST/dashboard-ui/dist" "$DEST/dashboard-ui/dist.old"
fi
mv "$DEST/dashboard-ui/dist.new" "$DEST/dashboard-ui/dist"
rm -rf "$DEST/dashboard-ui/dist.old"
chown -R root:discordlog "$DEST/dashboard-ui/dist"
chmod -R g+rX,o-rwx "$DEST/dashboard-ui/dist"

echo "== Restarting service =="
systemctl reset-failed discord-logger || true
systemctl restart discord-logger
sleep 8
systemctl is-active --quiet discord-logger
echo "Deploy complete."
