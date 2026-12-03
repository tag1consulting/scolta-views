<?php

declare(strict_types=1);

namespace Drupal\scolta_views_demo\Hook;

use Drupal\Core\Hook\Attribute\Hook;
use Drupal\views\Plugin\views\query\QueryPluginBase;
use Drupal\views\ViewExecutable;
use Symfony\Component\HttpFoundation\RequestStack;

/**
 * Makes the SQL views list the same rows as the Scolta index.
 */
class DemoHooks {

  public function __construct(protected RequestStack $requestStack) {}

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
      if (count((array) ($view->getExposedInput()['any_tags'] ?? [])) > 1) {
        $query->options['distinct'] = TRUE;
      }
    }
  }

  /**
   * Implements hook_ajax_render_alter().
   *
   * Views AJAX sends the address bar's query string with every request and
   * leaves out only the names of the form's input elements, not its selects.
   * Once a change has put the tags in the URL, removing one in the form does
   * not remove it from the request. Leaving the URL of the SQL view's AJAX
   * display alone keeps its rows right after a change; a visitor who enters
   * it through a filtered URL still cannot clear those filters.
   */
  #[Hook('ajax_render_alter')]
  public function ajaxRenderAlter(array &$data): void {
    if ($this->requestStack->getCurrentRequest()?->query->get('view_name') === 'articles_sql') {
      $data = array_values(array_filter($data, fn($command) => $command['command'] !== 'setBrowserUrl'));
    }
  }

}
