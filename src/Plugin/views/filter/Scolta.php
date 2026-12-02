<?php

declare(strict_types=1);

namespace Drupal\scolta_views\Plugin\views\filter;

use Drupal\scolta_views\ScoltaIndex;
use Drupal\views\Attribute\ViewsFilter;
use Drupal\views\Plugin\views\filter\InOperator;

/**
 * Filters on the values of one Scolta filter dimension.
 */
#[ViewsFilter('scolta')]
class Scolta extends InOperator {

  public function __construct(array $configuration, $plugin_id, $plugin_definition, protected ScoltaIndex $index) {
    parent::__construct($configuration, $plugin_id, $plugin_definition);
  }

  /**
   * {@inheritdoc}
   */
  protected function defineOptions() {
    $options = parent::defineOptions();
    $options['operator']['default'] = 'or';
    return $options;
  }

  /**
   * {@inheritdoc}
   */
  public function getValueOptions() {
    if (!isset($this->valueOptions)) {
      $values = $this->index->values($this->realField);
      $this->valueOptions = array_combine($values, $values);
    }
    return $this->valueOptions;
  }

  /**
   * {@inheritdoc}
   */
  public function operators() {
    return [
      'or' => [
        'title' => $this->t('Is one of'),
        'short' => $this->t('any of'),
        'short_single' => '=',
        'values' => 1,
      ],
      'and' => [
        'title' => $this->t('Is all of'),
        'short' => $this->t('all of'),
        'short_single' => '=',
        'values' => 1,
      ],
    ];
  }

  /**
   * {@inheritdoc}
   */
  public function query() {
    $this->query->addWhere($this->realField, $this->operator, array_values($this->value), $this->isExposed() ? $this->options['expose']['identifier'] : NULL);
  }

}
