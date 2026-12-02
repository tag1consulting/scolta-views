<?php

/**
 * @file
 * Saves the Scolta view as scolta_unsupported with one refused feature.
 *
 * Usage: drush php:script scripts/unsupported-view.php FEATURE. Saving
 * through the entity API skips validation; saving the view again in the Views
 * UI shows the message a site builder gets.
 */

declare(strict_types=1);

use Drupal\views\Entity\View;

$global = fn(string $field, string $plugin) => [
  $field => ['id' => $field, 'table' => 'views', 'field' => $field, 'plugin_id' => $plugin],
];
$view = View::load('articles_scolta')->createDuplicate();
$displays = $view->get('display');
$options = &$displays['default']['display_options'];

match ($extra[0]) {
  'relationship' => $options['relationships'] = [
    'tags' => ['id' => 'tags', 'table' => 'scolta_index', 'field' => 'tags', 'plugin_id' => 'standard'],
  ],
  'aggregation' => $options['group_by'] = TRUE,
  'ajax' => $options['use_ajax'] = TRUE,
  'format' => $options['style'] = ['type' => 'default'],
  'view-mode' => $options['row'] = ['type' => 'entity:node'],
  'all-items' => $options['pager'] = ['type' => 'none'],
  'or-group' => $options['filter_groups'] = ['operator' => 'OR', 'groups' => [1 => 'AND', 2 => 'AND']]
    and $options['filters']['category']['group'] = 2,
  'two-sorts' => $options['sorts']['title']['exposed'] = $options['sorts']['created']['exposed'] = FALSE,
  'custom-text' => $options['fields'] += $global('nothing', 'custom'),
  'contextual-filter' => $options['arguments'] = $global('null', 'null'),
  'exposed-operator' => $options['filters']['promoted']['expose']['use_operator'] = TRUE,
  'result-summary' => $options['header'] = $global('result', 'result'),
};

unset($displays['block_1']);
$displays['page_1']['display_options']['path'] = 'scolta-unsupported';
View::load('scolta_unsupported')?->delete();
$view->set('id', 'scolta_unsupported')
  ->set('label', "Scolta view with an unsupported feature: $extra[0]")
  ->set('display', $displays)
  ->save();
