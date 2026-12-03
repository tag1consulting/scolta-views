<?php

declare(strict_types=1);

namespace Drupal\scolta_views_demo\Hook;

use Drupal\Core\Hook\Attribute\Hook;
use Drupal\views\Plugin\views\query\QueryPluginBase;
use Drupal\views\ViewExecutable;

/**
 * Makes the SQL view list the same rows as the Scolta index.
 */
class DemoHooks {

  /**
   * Implements hook_views_query_alter().
   *
   * The index orders pages with equal values in page order, reversed when the
   * sort is descending, and a full build adds pages in node ID order. Views
   * cannot tie a fixed sort's direction to an exposed one, so the node ID
   * sort follows the first sort here.
   *
   * "Any of tags" joins the tags once per match, which lists an article with
   * two of them twice. DISTINCT is slow on a large table, so it is only
   * turned on when that filter has two values or more.
   */
  #[Hook('views_query_alter')]
  public function viewsQueryAlter(ViewExecutable $view, QueryPluginBase $query): void {
    if ($view->id() === 'articles_sql') {
      $query->orderby[array_key_last($query->orderby)]['direction'] = $query->orderby[0]['direction'];
      if (count($view->getExposedInput()['any_tags'] ?? []) > 1) {
        $query->options['distinct'] = TRUE;
      }
    }
  }

}
