<?php

declare(strict_types=1);

namespace Drupal\scolta_views_demo\Hook;

use Drupal\Core\Hook\Attribute\Hook;
use Drupal\views\Plugin\views\query\QueryPluginBase;
use Drupal\views\ViewExecutable;

/**
 * Makes the SQL view break ties the way the Scolta index does.
 */
class DemoHooks {

  /**
   * Implements hook_views_query_alter().
   *
   * The index orders pages with equal values in page order, reversed when the
   * sort is descending, and a full build adds pages in node ID order. Views
   * cannot tie a fixed sort's direction to an exposed one, so the node ID
   * sort follows the first sort here.
   */
  #[Hook('views_query_alter')]
  public function viewsQueryAlter(ViewExecutable $view, QueryPluginBase $query): void {
    if ($view->id() === 'articles_sql') {
      $query->orderby[array_key_last($query->orderby)]['direction'] = $query->orderby[0]['direction'];
    }
  }

}
