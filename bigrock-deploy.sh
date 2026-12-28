#!/bin/bash
# ClearTally auto-deploy for BigRock: pulls the hosting-build branch into ~/cleartally-app when it changes.
# The domain's document root is ~/cleartally-app/public. Usage: cleartally-deploy.sh [force]
# The .env file, storage/ and SSL check files on the server are never overwritten.
set -eo pipefail
exec 9>"$HOME/.cleartally-deploy.lock"; flock -n 9 || exit 0
R=$HOME/repositories/cleartally-build; D=$HOME/cleartally-app; U=https://github.com/kameriyaharman/account_erp.git
PATH=/usr/local/cpanel/3rdparty/lib/path-bin:/usr/local/bin:/usr/bin:/bin
PHP=/opt/cpanel/ea-php83/root/usr/bin/php
NEW=$(git ls-remote "$U" refs/heads/hosting-build | cut -f1)
[ -n "$NEW" ] || { echo "$(date) hosting-build branch not found"; exit 1; }
OLD=$(cat "$D/.deployed" 2>/dev/null || true)
[ "$NEW" = "$OLD" ] && [ "$1" != force ] && exit 0
echo "$(date) deploying $NEW"
if [ -d "$R/.git" ]; then
  git -C "$R" fetch -q --depth 1 origin hosting-build && git -C "$R" reset -q --hard FETCH_HEAD
else
  git clone -q --depth 1 -b hosting-build "$U" "$R"
fi
mkdir -p "$D"
rsync -a --delete --exclude /.git/ --exclude /.env --exclude /.deployed --exclude /storage/ \
  --exclude '/bootstrap/cache/*.php' --exclude /public/.well-known/ --exclude /public/cgi-bin/ "$R/" "$D/"
mkdir -p "$D"/storage/{logs,app/private,app/public,framework/{cache/data,sessions,views}} "$D/bootstrap/cache"
cd "$D"
[ -f .env ] || { echo "no .env yet, files copied only"; exit 0; }
rm -f bootstrap/cache/*.php
$PHP artisan migrate --force
$PHP artisan config:cache
echo "$NEW" > .deployed
echo "$(date) CLEARTALLY_DEPLOY_DONE"
