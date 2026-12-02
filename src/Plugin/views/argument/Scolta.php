<?php

declare(strict_types=1);

namespace Drupal\scolta_views\Plugin\views\argument;

use Drupal\views\Attribute\ViewsArgument;
use Drupal\views\Plugin\views\argument\ArgumentPluginBase;

/**
 * Takes one value of a Scolta filter dimension from the URL.
 */
#[ViewsArgument('scolta')]
class Scolta extends ArgumentPluginBase {

  /**
   * {@inheritdoc}
   */
  public function query($group_by = FALSE) {
    $this->query->addWhere($this->realField, 'or', [$this->argument]);
  }

}
