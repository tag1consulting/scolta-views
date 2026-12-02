#!/usr/bin/env bash
# Prints the index files' sizes and the time to write the sorts file.
set -euo pipefail
cd "$(dirname "$0")/.."
docker compose exec -T php sh -c '
  cd web/sites/default/files/scolta-pagefind/pagefind
  for f in scolta.*.facets scolta-views.*.sorts pagefind.*.pf_meta; do echo "$f $(stat -c %s "$f")"; done
  echo "fragment/ $(ls fragment | wc -l) files, $(du -sb fragment | cut -f1) bytes"
  echo "index/ $(ls index | wc -l) files, $(du -sb index | cut -f1) bytes"
  rm scolta-views.*.sorts'
docker compose exec -T php drush php:eval '
  $start = microtime(TRUE);
  \Drupal::service(\Drupal\scolta_views\ScoltaIndex::class)->ensureSortsFile();
  printf("sorts file written in %.3f s\n", microtime(TRUE) - $start);'
