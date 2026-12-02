#!/usr/bin/env bash
# Builds the demo site from nothing: ./up.sh [small|large]
set -euo pipefail
cd "$(dirname "$0")"

case "${1:-small}" in
  small) count=5000 ;;
  large) count=100000 ;;
  *) echo "usage: $0 [small|large]" >&2; exit 1 ;;
esac

export UID
GID=$(id -g)
export GID

# Made here, or Docker makes the volume's mount point owned by root.
mkdir -p web/sites/default/files
# Cron runs Scolta's rebuild queue; it must not start a build of its own
# while this script builds the site and the index.
docker compose stop cron
docker compose up -d --build --wait php web
php() { docker compose exec -T php "$@"; }

docker compose exec -T -u root php sh -c 'rm -rf web/sites/default/files/* && chown www-data: web/sites/default/files'
php composer install --no-interaction --no-progress
php sh -c 'chmod u+w web/sites/default && rm -f web/sites/default/settings.php'
php drush site:install standard --db-url=mysql://drupal:drupal@db/drupal --account-pass=admin --site-name="Scolta Views demo" -y
php drush recipe core/recipes/article_tags
php drush pm:install scolta scolta_views scolta_views_demo -y
php drush config:set scolta.settings pagefind.auto_rebuild 0 -y
php drush php:script scripts/generate.php "$count"
php drush config:set scolta.settings pagefind.auto_rebuild 1 -y
php drush scolta:build
docker compose up -d cron

echo "Demo ready at http://localhost:$(docker compose port web 80 | cut -d: -f2)/articles-scolta (admin / admin)"
