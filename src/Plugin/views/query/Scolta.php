<?php

declare(strict_types=1);

namespace Drupal\scolta_views\Plugin\views\query;

use Drupal\Core\StringTranslation\TranslatableMarkup;
use Drupal\views\Attribute\ViewsQuery;
use Drupal\views\Plugin\views\join\JoinPluginBase;
use Drupal\views\Plugin\views\query\QueryPluginBase;
use Drupal\views\ViewExecutable;

/**
 * Compiles a view into a listing spec that the browser runs.
 *
 * Nothing is executed on the server. Filters, the sort, the pager and the
 * fields become the spec, and validate() refuses anything the browser cannot
 * reproduce from the index files.
 */
#[ViewsQuery(
  id: 'scolta',
  title: new TranslatableMarkup('Scolta index'),
  help: new TranslatableMarkup('Runs the listing in the browser against the Scolta index files.'),
)]
class Scolta extends QueryPluginBase {

  /**
   * Filter groups, recorded by Views through setWhereGroup().
   *
   * @var array
   */
  public $where = [];

  /**
   * Conditions: dimension, operator ("or" or "and"), values, identifier.
   *
   * @var array[]
   */
  public array $conditions = [];

  /**
   * Sort fields and directions, cleared by the exposed form on a choice.
   *
   * @var array[]
   */
  public $orderby = [];

  /**
   * The compiled listing spec.
   */
  public array $spec = [];

  /**
   * Adds a condition.
   *
   * @param string $dimension
   *   The filter dimension.
   * @param string $operator
   *   Either "or", for any of the values, or "and", for all of them.
   * @param string[] $values
   *   The dimension values.
   * @param string|null $identifier
   *   The exposed filter's identifier, for the browser to read new input.
   */
  public function addWhere(string $dimension, string $operator, array $values, ?string $identifier = NULL): void {
    $this->conditions[] = [
      'dimension' => $dimension,
      'operator' => $operator,
      'values' => $values,
      'identifier' => $identifier,
    ];
  }

  /**
   * Adds a sort, called by the core sort handler.
   */
  public function addOrderBy($table, $field = NULL, $order = 'ASC', $alias = '', $params = []): void {
    $this->orderby[] = ['field' => $field, 'order' => strtolower($order)];
  }

  /**
   * There are no tables to join; handlers call this through ensureMyTable().
   */
  public function ensureTable($table, $relationship = NULL, ?JoinPluginBase $join = NULL) {
    return $table;
  }

  /**
   * {@inheritdoc}
   */
  public function build(ViewExecutable $view) {
    $exposedFilters = $exposedSorts = [];
    foreach ($view->filter as $filter) {
      if ($filter->isExposed()) {
        $exposedFilters[] = [
          'dimension' => $filter->realField,
          'operator' => $filter->operator,
          'identifier' => $filter->options['expose']['identifier'],
        ];
      }
    }
    foreach ($view->sort as $sort) {
      if ($sort->isExposed()) {
        $exposedSorts[$sort->options['expose']['field_identifier']] = $sort->realField;
      }
    }
    $fields = [];
    foreach ($view->field as $id => $field) {
      if (empty($field->options['exclude'])) {
        $fields[] = [
          'id' => $id,
          'label' => $field->label(),
          'source' => $field->definition['source'],
          'key' => $field->realField,
          'format' => $field->options['format'],
        ];
      }
    }
    $pager = $view->getPager();
    $this->spec = [
      'filters' => $this->conditions,
      'exposedFilters' => $exposedFilters,
      'sort' => $this->orderby[0] ?? NULL,
      'exposedSorts' => $exposedSorts,
      'pager' => [
        'type' => $pager->getPluginId(),
        'itemsPerPage' => (int) $pager->getItemsPerPage(),
        'offset' => (int) $pager->getOffset(),
        'page' => (int) $pager->getCurrentPage(),
        'totalPages' => (int) ($pager->options['total_pages'] ?? 0),
      ],
      'fields' => $fields,
    ];
  }

  /**
   * {@inheritdoc}
   */
  public function execute(ViewExecutable $view) {
    $view->result = [];
    $view->total_rows = 0;
  }

  /**
   * {@inheritdoc}
   */
  public function validate() {
    $display = $this->displayHandler;
    $errors = [];

    if ($display->getHandlers('relationship')) {
      $errors[] = $this->t('Relationships are not supported. The Scolta index holds one row per page and cannot join anything to it.');
    }
    if ($display->getOption('group_by')) {
      $errors[] = $this->t('Aggregation is not supported. The browser counts the pages that match; it cannot group or sum them.');
    }
    if ($display->ajaxEnabled()) {
      $errors[] = $this->t('Use AJAX must be off. The listing already runs in the browser.');
    }
    if ($display->getOption('style')['type'] !== 'scolta_listing') {
      $errors[] = $this->t('Use the "Scolta listing" format. Other formats render rows on the server, and the server has none.');
    }
    elseif ($display->getOption('row')['type'] !== 'fields') {
      $errors[] = $this->t('Show fields. A view mode needs the rendered entity, and the browser only has the indexed fragment.');
    }
    if (!$display->getPlugin('pager')->getItemsPerPage()) {
      $errors[] = $this->t('Use a pager or a fixed number of items. Every row on screen loads its own fragment file, so listing all items does not scale.');
    }

    $groups = $display->getOption('filter_groups');
    $filtersPerGroup = array_count_values(array_map(fn($filter) => $filter->options['group'], $display->getHandlers('filter')));
    if (($groups['operator'] === 'OR' && count($filtersPerGroup) > 1) || array_filter($groups['groups'], fn($operator, $group) => $operator === 'OR' && ($filtersPerGroup[$group] ?? 0) > 1, ARRAY_FILTER_USE_BOTH)) {
      $errors[] = $this->t('Filters can only be combined with AND. Use the "Is one of" operator for alternatives within one dimension.');
    }

    $sorts = $display->getHandlers('sort');
    $fixedSorts = array_filter($sorts, fn($sort) => !$sort->isExposed());
    if (count($fixedSorts) + (count($fixedSorts) < count($sorts) ? 1 : 0) > 1) {
      $errors[] = $this->t('Only one sort can apply at a time. Ties keep index order. Remove the other sorts, or expose them all so the visitor picks one.');
    }

    foreach (['field', 'filter', 'sort', 'argument'] as $type) {
      foreach ($display->getHandlers($type) as $handler) {
        if ($handler->table !== 'scolta_index') {
          $errors[] = $this->t('@handler is not in the Scolta index, so the browser cannot apply it.', ['@handler' => $handler->adminLabel()]);
        }
      }
    }
    foreach ($display->getHandlers('filter') as $filter) {
      if ($filter->isExposed() && ($filter->options['expose']['use_operator'] || $filter->isAGroup())) {
        $errors[] = $this->t('@handler: exposed operators and grouped filters are not supported.', ['@handler' => $filter->adminLabel()]);
      }
    }
    foreach (['header', 'footer', 'empty'] as $area) {
      foreach ($display->getHandlers($area) as $handler) {
        if ($handler->getPluginId() === 'result') {
          $errors[] = $this->t('The result summary is rendered on the server, which does not know the total.');
        }
      }
    }
    return array_map(fn($error) => $this->t('Display "@display": @error', [
      '@display' => $display->display['display_title'],
      '@error' => $error,
    ]), $errors);
  }

}
