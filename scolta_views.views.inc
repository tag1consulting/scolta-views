<?php

/**
 * @file
 * Views data for the Scolta index.
 */

declare(strict_types=1);

/**
 * Implements hook_views_data().
 *
 * One column per fragment key the listing can show, plus one per mapped sort
 * and filter dimension.
 */
function scolta_views_views_data(): array {
  $mappings = \Drupal::config('scolta.settings')->get('field_mappings');
  $data['scolta_index']['table'] = [
    'group' => t('Scolta index'),
    'base' => [
      'field' => 'url',
      'title' => t('Scolta index (client side)'),
      'help' => t('Pages in the Scolta index, filtered, sorted and paged in the browser.'),
      'query_id' => 'scolta',
    ],
  ];
  $columns = [
    'title' => t('Title'),
    'url' => t('URL'),
    'date' => t('Date changed (Y-m-d)'),
    'type' => t('Content type'),
    'entity_type' => t('Entity type'),
    'entity_id' => t('Entity ID'),
    'image' => t('Image URL'),
  ];
  foreach ($columns as $key => $title) {
    $data['scolta_index'][$key] = [
      'title' => $title,
      'help' => t('Fragment value %key.', ['%key' => $key]),
      'field' => ['id' => 'scolta', 'source' => $key === 'url' ? 'url' : 'meta'],
    ];
  }
  foreach (['date', ...array_values($mappings['sortable'] ?? [])] as $dimension) {
    $data['scolta_index'][$dimension] = ($data['scolta_index'][$dimension] ?? []) + [
      'title' => $dimension,
      'help' => t('Sort dimension %key.', ['%key' => $dimension]),
      'field' => ['id' => 'scolta', 'source' => 'meta'],
    ];
    $data['scolta_index'][$dimension]['sort'] = ['id' => 'standard'];
  }
  foreach ($mappings['filters'] ?? [] as $dimension) {
    $data['scolta_index'][$dimension] = [
      'title' => $data['scolta_index'][$dimension]['title'] ?? $dimension,
      'help' => t('Filter dimension %key.', ['%key' => $dimension]),
      'field' => ['id' => 'scolta', 'source' => 'filters'],
      'filter' => ['id' => 'scolta'],
      'argument' => ['id' => 'scolta'],
    ] + ($data['scolta_index'][$dimension] ?? []);
  }
  return $data;
}
